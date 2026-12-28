// Ü1.3 (ürünleşme planı §3.1, §8.1): acad.pgp tablosu (≈ 250 varsayılan takma ad, içe/dışa aktarma, kalıcılık),
// sarmalayıcı komutlar (LA/-LAYER, ZOOM seçenekleri + Önceki yığını + gerçek zamanlı, -PAN, PR, OPEN/SAVE/…, UNITS,
// CAL/QUICKCALC), komut önekleri (_ . - ') ve şeffaf komut yığını ('Z, 'P, 'CAL, 'LA, 'OSNAP, 'ORTHO).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadDocument } from '../src/document.js';
import { Editor, resolveCommand } from '../src/editor.js';
import {
  DEFAULT_PGP, parsePgp, formatPgp, lookupDefault, parseCommandWord, pgpState, effectiveAliases, diffFromDefaults,
  applyTable, resetPgp, loadPgp, savePgp, undefine, redefine, STORE_KEY, STORE_OFF, STORE_UNDEF,
} from '../src/cmdline/pgp.js';
import { spaceSubmits } from '../src/cmdkeys.js';
import { setHost, getHost } from '../src/ext-api.js';
import { isTransparentName, MAX_DEPTH } from '../src/cmdline/transparent.js';
import { ZOOM_KW } from '../src/cmdline/zoom.js';
import { evalCal, calText } from '../src/cmdline/cal.js';
import { keywordConflicts } from '../src/prompt.js';
import { classifyCommand, resolveForReview } from '../src/review/mode.js';
import { CommandEngine, parseScript } from '../src/cmdengine.js';
import { ACI } from '../src/colors.js';

const EXT_DIR = new URL('../src/ext/', import.meta.url);
for (const f of fs.readdirSync(EXT_DIR).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, EXT_DIR));
const { LAYER_KW, layerMatcher, parseLayerColor, UNIT_CHOICES } = await import('../src/ext/cmdwrap.js');
const { targetStatus } = await import('../src/ext/pgpedit.js');

function mkEditor(doc = new CadDocument()) {
  const calls = [];
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-10, -10, 110, 70], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y],
    request() {}, requestOverlay() {},
    zoomExtents() { calls.push(['ext']); this.view = { cx: 50, cy: 30, s: 2 }; },
    zoomBox(b, pad) { calls.push(['box', b, pad]); this.view = { cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, s: 3 }; },
    zoomAt(x, y, f) { calls.push(['at', f]); this.view = { ...this.view, s: this.view.s * f }; },
  };
  const msgs = [], prompts = [], tabs = [], texts = [], files = [];
  const app = {
    renderer, doc, message: (m, err) => msgs.push([m, !!err]), prompt: (p) => prompts.push(p), onTool() {},
    showTab: (n) => tabs.push(n), showText: (title, text) => texts.push(text), aliases: pgpState.user,
    fileOps: { open: () => files.push('open'), new: () => files.push('new'), qsave: () => files.push('qsave'), saveas: () => files.push('saveas'), close: () => files.push('close') },
  };
  const ed = new Editor(app);
  return { ed, doc, renderer, calls, msgs, prompts, app, tabs, texts, files };
}
const lastMsg = (msgs) => msgs.at(-1)?.[0] || '';

beforeEach(() => { resetPgp(); pgpState.undefined.clear(); });

// ---------------------------------------------------------------- tablo
test('varsayılan acad.pgp: ≈ 250+ takma ad, yinelenen yok, istenen AutoCAD kısaltmaları var', () => {
  assert.ok(DEFAULT_PGP.length >= 250, `takma ad sayısı: ${DEFAULT_PGP.length}`);
  const names = DEFAULT_PGP.map(([a]) => a);
  assert.equal(new Set(names).size, names.length, 'yinelenen takma ad');
  const want = {
    L: 'LINE', C: 'CIRCLE', PL: 'PLINE', REC: 'RECTANG', TR: 'TRIM', EX: 'EXTEND', O: 'OFFSET', CO: 'COPY', CP: 'COPY', M: 'MOVE',
    RO: 'ROTATE', SC: 'SCALE', MI: 'MIRROR', F: 'FILLET', CHA: 'CHAMFER', H: 'HATCH', DI: 'DIST', MA: 'MATCHPROP', LA: 'LAYER',
    ST: 'STYLE', Z: 'ZOOM', P: 'PAN', E: 'ERASE', X: 'EXPLODE', B: 'BLOCK', I: 'INSERT', W: 'WBLOCK', XR: 'XREF', PE: 'PEDIT',
    BR: 'BREAK', J: 'JOIN', AR: 'ARRAY', LEN: 'LENGTHEN', S: 'STRETCH', AL: 'ALIGN', DLI: 'DIMLINEAR', DAL: 'DIMALIGNED',
    DAN: 'DIMANGULAR', DRA: 'DIMRADIUS', DDI: 'DIMDIAMETER', DCO: 'DIMCONTINUE', DBA: 'DIMBASELINE', MT: 'MTEXT', T: 'MTEXT',
    DT: 'TEXT', LE: 'QLEADER', ME: 'MEASURE', DIV: 'DIVIDE', POL: 'POLYGON', EL: 'ELLIPSE', SPL: 'SPLINE', XL: 'XLINE', RAY: undefined,
    PO: 'POINT', DO: 'DONUT', RE: 'REGEN', REA: 'REGENALL', OP: 'OPTIONS', UN: 'UNITS', PU: 'PURGE', AA: 'AREA', LI: 'LIST',
    ID: undefined, QC: 'QUICKCALC', PR: 'PROPERTIES', CH: 'PROPERTIES', ADC: 'ADCENTER', TP: 'TOOLPALETTES', '-LA': '-LAYER', '-P': '-PAN',
  };
  const m = Object.fromEntries(DEFAULT_PGP);
  for (const [a, c] of Object.entries(want)) if (c) assert.equal(m[a], c, a);
});

test('acad.pgp okuma/yazma: yorumlar, dış komutlar, hatalı satırlar; gidiş-dönüş', () => {
  const text = [
    ';  acad.pgp örneği', 'CATALOG, DIR /W, 8,File specification: ,', 'EDIT,     START NOTEPAD, 1,File to edit: ,',
    'L,        *LINE', 'la,*layer ; satır sonu yorumu', '-LA,      *-LAYER', '3A,       *3DARRAY', 'BOZUK SATIR', 'X,*', 'KK , * TRIM', '',
  ].join('\r\n');
  const r = parsePgp(text);
  assert.deepEqual(r.aliases, { L: 'LINE', LA: 'LAYER', '-LA': '-LAYER', '3A': '3DARRAY', KK: 'TRIM' });
  assert.deepEqual(r.external.map((e) => e.name), ['CATALOG', 'EDIT']);
  assert.deepEqual(r.errors.map((e) => e.line), [8, 9]);
  const out = formatPgp(r.aliases, { header: ['başlık'] });
  assert.match(out, /^; başlık\r\n/);
  assert.deepEqual(parsePgp(out).aliases, r.aliases, 'gidiş-dönüş');
  assert.deepEqual(parsePgp(formatPgp(Object.fromEntries(DEFAULT_PGP))).aliases, Object.fromEntries(DEFAULT_PGP), 'bütün varsayılan tablo');
});

test('kullanıcı katmanı: ekle/değiştir/sil, varsayılandan fark, kalıcılık (localStorage)', () => {
  const tbl = effectiveAliases();
  delete tbl.PR; tbl.KK = 'TRIM'; tbl.C = 'COPY';
  const d = diffFromDefaults(tbl);
  assert.deepEqual(d.user, { C: 'COPY', KK: 'TRIM' });
  assert.deepEqual(d.off, ['PR']);
  applyTable(tbl);
  assert.equal(lookupDefault('PR'), null, 'silinen varsayılan');
  assert.equal(lookupDefault('PROPS'), 'PROPERTIES');
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  savePgp(storage);
  assert.deepEqual(JSON.parse(store.get(STORE_KEY)), { C: 'COPY', KK: 'TRIM' });
  assert.deepEqual(JSON.parse(store.get(STORE_OFF)), ['PR']);
  resetPgp();
  assert.equal(lookupDefault('PR'), 'PROPERTIES');
  loadPgp(storage);
  assert.equal(pgpState.user.KK, 'TRIM');
  assert.equal(lookupDefault('PR'), null);
  // eski biçim (voltcad.aliases yalnız) de okunur
  loadPgp({ getItem: (k) => (k === STORE_KEY ? '{"cc":"copy"}' : null) });
  assert.deepEqual(pgpState.user, { CC: 'COPY' });
});

test('önekler: _ İngilizce ad, . yerleşik, - komut satırı, \' şeffaf (birleşik biçimler dahil)', () => {
  assert.deepEqual(parseCommandWord('_LINE'), { word: 'LINE', up: 'LINE', global: true, builtin: false, transparent: false, dash: false });
  assert.deepEqual(parseCommandWord('._-layer'), { word: '-layer', up: '-LAYER', global: true, builtin: true, transparent: false, dash: true });
  assert.deepEqual(parseCommandWord('-_.LAYER'), { word: '-LAYER', up: '-LAYER', global: true, builtin: true, transparent: false, dash: true });
  assert.deepEqual(parseCommandWord("'_zoom"), { word: 'zoom', up: 'ZOOM', global: true, builtin: false, transparent: true, dash: false });
  for (const [raw, name] of [['_LINE', 'line'], ['.LINE', 'line'], ['._LINE', 'line'], ["'Z", 'zoom'], ["'_P", 'pan'], ['-LA', 'layercl'],
    ['_-LAYER', 'layercl'], ['-LAYER', 'layercl'], ['LA', 'layer'], ['PR', 'properties'], ['CH', 'properties'], ['MO', 'properties'],
    ['QC', 'quickcalc'], ['CAL', 'cal'], ['UN', 'units'], ['-UN', 'unitscl'], ['-P', 'pancl'], ['ADC', 'adcenter'], ['REA', 'regen'],
    ['OPEN', 'fileopen'], ['NEW', 'filenew'], ['QSAVE', 'qsave'], ['SAVE', 'saveas'], ['SAVEAS', 'saveas'], ['CLOSE', 'fileclose'],
    ['DIMLIN', 'dimlin'], ['LINEWEIGHT', 'lweight'], ['L', 'line'], ['DIV', 'divide'], ['PU', 'purge']]) {
    assert.equal(resolveCommand(raw), name, raw);
  }
  assert.equal(resolveForReview('_PR', { aliases: {}, resolve: resolveCommand }), 'properties', 'inceleme modu önekleri de çözer');
});

// ---------------------------------------------------------------- Editor.run
test('Editor.run: kullanıcı takma adı önce, "." onu atlar; varsayılan pgp eksikleri tamamlar; UNDEFINE/REDEFINE', () => {
  const { ed, tabs, msgs, app } = mkEditor();
  ed.run('PR'); assert.deepEqual(tabs, ['props']);
  ed.run('LA'); assert.deepEqual(tabs, ['props', 'layers']);
  pgpState.user.L = 'CIRCLE';
  ed.run('L'); assert.equal(ed.tool?.name, 'circle', 'kullanıcı takma adı');
  ed.cancel();
  ed.run('.L'); assert.equal(ed.tool?.name, 'line', '"." yerleşik tabloyu kullanır');
  ed.cancel();
  delete pgpState.user.L;
  undefine('LINE');
  let lisp = null;
  app.lispCommand = (n) => { lisp = n; return true; };
  ed.run('LINE'); assert.equal(ed.tool, null); assert.equal(lisp, 'LINE', 'tanımsız komut: LISP C:LINE');
  lisp = null; ed.run('L'); assert.equal(lisp, 'LINE', 'takma ad da tanımsız komuta gider: c:LINE çalışır (c:L değil)');
  ed.run('.LINE'); assert.equal(ed.tool?.name, 'line', '.LINE yerleşik komutu çalıştırır');
  ed.cancel();
  app.lispCommand = () => false;
  ed.run('LINE'); assert.match(lastMsg(msgs), /Bilinmeyen komut/);
  redefine('LINE');
  ed.run('LINE'); assert.equal(ed.tool?.name, 'line');
  ed.cancel();
  ed.run('_ZOOM'); assert.equal(ed.tool?.name, 'zoom');
});

test('dosya ve panel sarmalayıcıları; değişiklik varsa onay', async () => {
  const { ed, files, doc, app } = mkEditor();
  ed.run('OPEN'); ed.run('QSAVE'); ed.run('SAVE'); ed.run('SAVEAS');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(files, ['open', 'qsave', 'saveas', 'saveas']);
  doc.dirty = true;
  let asked = 0;
  app.confirm = async () => { asked++; return false; };
  const { setHost, getHost } = await import('../src/ext-api.js');
  const prev = getHost();
  setHost({ ...(prev || {}), app, editor: ed, modelDoc: doc });
  try {
    await ed.run('NEW'); await new Promise((r) => setTimeout(r, 0));
    assert.equal(asked, 1); assert.equal(files.length, 4, 'reddedilince yeni çizim yok');
    ed.run('OPEN'); await new Promise((r) => setTimeout(r, 0));
    assert.equal(asked, 1, 'OPEN kendisi sormaz: openBuffer dosya seçilince sorar (çift onay yok)');
    assert.equal(files.at(-1), 'open');
    app.confirm = async () => true;
    ed.run('CLOSE'); await new Promise((r) => setTimeout(r, 0));
    assert.equal(files.at(-1), 'close');
  } finally { if (prev) setHost(prev); }
});

// ---------------------------------------------------------------- ZOOM / PAN
test('ZOOM: tıklanabilir seçenekler, Türkçe kısaltmalar AutoCAD harfleriyle çakışmaz; Dinamik, gerçek zamanlı; Önceki yığını', () => {
  assert.deepEqual(keywordConflicts(ZOOM_KW), []);
  const { ed, renderer, calls } = mkEditor();
  ed.run('Z');
  const opts = ed.promptOptions();
  assert.equal(opts.length, 8);
  assert.ok(opts.some((o) => o.submit === '_Previous'));
  ed.chooseKeyword('_Extents');
  assert.deepEqual(calls.at(-1), ['ext']);
  for (const [k, want] of [['K', 'ext'], ['T', 'ext'], ['A', 'ext'], ['E', 'ext']]) { ed.run('Z'); ed.input(k); assert.deepEqual(calls.at(-1), [want], k); }
  renderer.view = { cx: 1, cy: 2, s: 1 };
  ed.run('Z'); ed.input('Ö'); // Önceki
  assert.deepEqual(renderer.view, { cx: 50, cy: 30, s: 2 });
  ed.run('Z'); ed.input('R'); ed.input('0,0'); ed.input('4,2'); // penceRe
  assert.deepEqual(calls.at(-1), ['box', [0, 0, 4, 2], 0]);
  ed.run('Z'); ed.input('D'); ed.tool.onPoint([7, 8]);
  assert.equal(renderer.view.cx, 7); assert.equal(renderer.view.cy, 8);
  ed.run('Z'); ed.input('L'); ed.input('2x'); // öLçek
  assert.equal(renderer.view.s, 6);
  ed.run('Z'); ed.enter();
  assert.equal(ed.tool.realtime, 'zoom');
  ed.enter(); assert.equal(ed.tool, null);
  // Önceki yığını en çok 10 görünüm tutar
  for (let i = 0; i < 15; i++) { renderer.view = { cx: i, cy: 0, s: 1 }; ed.pushView(); }
  assert.equal(ed.viewStack.length, 10);
});

test('-PAN: baz noktası ve ikinci nokta; Enter ilk noktayı yer değiştirme sayar', () => {
  const { ed, renderer } = mkEditor();
  renderer.view = { cx: 0, cy: 0, s: 1 };
  ed.run('-P'); ed.input('0,0'); ed.input('10,5');
  assert.deepEqual(renderer.view, { cx: -10, cy: -5, s: 1 });
  ed.run('-PAN'); ed.input('3,4'); ed.enter();
  assert.deepEqual(renderer.view, { cx: -13, cy: -9, s: 1 });
  ed.run('Z'); ed.input('P');
  assert.deepEqual(renderer.view, { cx: -10, cy: -5, s: 1 }, '-PAN Önceki yığınına yazar');
});

// ---------------------------------------------------------------- şeffaf komutlar
test("şeffaf 'Z: ÇİZGİ askıda, >> istemi, bitince ÇİZGİ ilk noktadan sürer", () => {
  const { ed, doc, prompts, msgs, calls } = mkEditor();
  ed.run('L'); ed.tool.onPoint([0, 0]);
  const line = ed.tool;
  ed.input("'Z");
  assert.equal(ed.tool.name, 'zoom'); assert.equal(ed.transStack.length, 1);
  ed.input('E');
  assert.deepEqual(calls.at(-1), ['ext']);
  assert.equal(ed.tool, line, 'dış komut geri geldi');
  assert.equal(ed.transStack.length, 0);
  assert.match(lastMsg(msgs), /sürdürülüyor/);
  ed.input('10,0');
  assert.equal(doc.items.size, 1, 'çizgi ilk noktadan çizildi');
  const e = doc.items.get(doc.order[0]).e;
  assert.deepEqual([e.startPoint.x, e.endPoint.x], [0, 10]);
  assert.equal(ed.lastCommand, 'line', "şeffaf komut son komutu değiştirmez");
  ed.cancel();
  void prompts;
});

test("şeffaf komut istemi '>>' ile başlar; Esc yalnız şeffaf komutu kapatır; izinsiz komut reddedilir", () => {
  const { ed, prompts, msgs } = mkEditor();
  ed.run('L'); ed.tool.onPoint([0, 0]);
  const line = ed.tool;
  ed.input("'Z");
  assert.ok(prompts.at(-1).startsWith('>>'), prompts.at(-1));
  assert.equal(ed.cancel(), true, 'Esc: şeffaf komut iptal');
  assert.equal(ed.tool, line);
  ed.input("'ERASE");
  assert.match(lastMsg(msgs), /başka bir komut sürerken kullanılamaz/);
  assert.equal(ed.tool, line);
  ed.input("'ORTHO"); // anında biter (ya da kendi istemi): ÇİZGİ sürer
  if (ed.tool !== line) ed.enter();
  assert.equal(ed.tool, line);
  ed.input("'LA");
  assert.equal(ed.tool, line, "'LA paneli açar, komut sürer");
  ed.cancel();
  assert.equal(ed.tool, null);
});

test("iç içe şeffaf komutlar ve yığın sınırı; yeni komut bütün yığını iptal eder", () => {
  const { ed, msgs } = mkEditor();
  ed.run('L'); ed.tool.onPoint([0, 0]);
  ed.input("'P");
  assert.equal(ed.tool.name, 'pan');
  ed.input("'Z");
  assert.equal(ed.transStack.length, 2);
  ed.input('E');
  assert.equal(ed.tool.name, 'pan', 'ZOOM bitti, KAYDIR sürer');
  ed.enter();
  assert.equal(ed.tool.name, 'line');
  for (let i = 0; i < MAX_DEPTH + 1; i++) ed.input("'-P");
  assert.equal(ed.transStack.length, MAX_DEPTH);
  assert.match(lastMsg(msgs), /iç içe/);
  ed.run('C'); // yeni komut
  assert.equal(ed.transStack.length, 0);
  assert.equal(ed.tool.name, 'circle');
  ed.cancel();
  assert.ok(isTransparentName('sv_osmode') && isTransparentName('osnapcmd') && !isTransparentName('erase'));
});

test("'CAL: sonuç dış komutun istemine girdi olur (nokta ve mesafe)", () => {
  const { ed, doc } = mkEditor();
  ed.run('L'); ed.input('0,0');
  ed.input("'CAL");
  assert.equal(ed.tool.name, 'cal');
  ed.input('[10,20]+[5,5]');
  assert.equal(doc.items.size, 1);
  const e = doc.items.get(doc.order[0]).e;
  assert.deepEqual([e.endPoint.x, e.endPoint.y], [15, 25]);
  ed.cancel();
  assert.deepEqual(evalCal('2*(3+4)^2/7'), 14);
  assert.ok(Math.abs(evalCal('sqrt(2)*sqrt(2)') - 2) < 1e-12);
  assert.ok(Math.abs(evalCal('sin(30)') - 0.5) < 1e-12);
  assert.deepEqual(evalCal('mid([0,0],[10,4])'), [5, 2]);
  assert.equal(evalCal('dist([0,0],[3,4])'), 5);
  assert.equal(evalCal('ang([0,0],[0,-1])'), 270);
  assert.deepEqual(evalCal('2*[1,2,3]'), [2, 4, 6]);
  assert.equal(evalCal('-pi+pi'), 0);
  assert.equal(calText([1 / 3, 2]), '0.33333333,2');
  for (const bad of ['', '2+', 'foo(1)', '[1]', '1/0', 'alert(1)', '2;3']) assert.throws(() => evalCal(bad), bad);
});

// ---------------------------------------------------------------- -LAYER
test('-LAYER: Yap/Geçerli/yeNi/Kapat/aÇ/Dondur/çÖz/KİLitle/rEnk/?; AutoCAD harfleri; joker', () => {
  assert.deepEqual(keywordConflicts(LAYER_KW), []);
  const { ed, doc, texts } = mkEditor();
  ed.run('-LA');
  ed.input('M'); ed.input('ELEK');
  assert.equal(ed.currentLayer, 'ELEK'); assert.ok(doc.layers.has('ELEK'));
  ed.input('N'); ed.input('A1,A2,B1');
  assert.ok(['A1', 'A2', 'B1'].every((n) => doc.layers.has(n)));
  ed.input('OFF'); ed.input('A*');
  assert.ok(doc.layers.get('A1').off && doc.layers.get('A2').off && !doc.layers.get('B1').off);
  ed.input('aç'); ed.input('A2');
  assert.equal(doc.layers.get('A2').off, false);
  ed.input('F'); ed.input('B?');
  assert.equal(doc.layers.get('B1').frozen, true);
  ed.input('Ö'); ed.input('B1');
  assert.equal(doc.layers.get('B1').frozen, false);
  ed.input('KİL'); ed.input('A1');
  assert.equal(doc.layers.get('A1').locked, true);
  ed.input('U'); ed.input('A1');
  assert.equal(doc.layers.get('A1').locked, false);
  ed.input('C'); ed.input('kırmızı'); ed.input('A1');
  assert.equal(doc.layers.get('A1').color, ACI[1]);
  ed.input('S'); ed.input('0');
  assert.equal(ed.currentLayer, '0');
  ed.input('D'); ed.input('0'); // Dondur: geçerli katman donmaz
  assert.equal(doc.layers.get('0').frozen, false);
  ed.input('?'); ed.enter();
  assert.match(texts.at(-1), /ELEK/);
  ed.input('LW'); ed.input('0,35'); ed.input('ELEK');
  assert.equal(doc.layers.get('ELEK').lw, 35);
  ed.input('P'); ed.input('N'); ed.input('B1');
  assert.equal(doc.layers.get('B1').plot, false);
  ed.input('R'); ed.input('B1'); ed.input('B9');
  assert.ok(doc.layers.has('B9') && !doc.layers.has('B1'));
  ed.enter();
  assert.equal(ed.tool, null);
  assert.ok(layerMatcher('a*,?2')('A1') && layerMatcher('a*,?2')('B2') && !layerMatcher('a*')('B1'));
  assert.equal(parseLayerColor('5'), ACI[5]); assert.equal(parseLayerColor('#AABBCC'), '#aabbcc'); assert.equal(parseLayerColor('0'), null);
});

test('-UNITS ve script/LISP: pgp takma adları betikte de çalışır', async () => {
  const { ed, doc } = mkEditor();
  ed.run('-UN'); ed.input('T');
  assert.equal(doc.units, 6, 'Metre');
  assert.deepEqual(keywordConflicts(UNIT_CHOICES), []);
  pgpState.user.KK = 'LINE';
  const eng = new CommandEngine({ doc, editor: ed, app: ed.app, evalLisp: async () => null });
  await eng.run(parseScript('KK 0,0 10,0 \n'));
  assert.equal([...doc.items.values()].filter((it) => it.e.type === 'LINE').length, 1);
});

test('inceleme modu sınıfları ve ALIASEDIT durum sütunu', () => {
  for (const n of ['layer', 'properties', 'pancl', 'redraw', 'cal', 'quickcalc', 'fileopen']) assert.equal(classifyCommand(n), 'allow', n);
  for (const n of ['layercl', 'units', 'unitscl', 'filenew', 'qsave', 'saveas', 'fileclose', 'adcenter', 'undefine', 'redefine', 'reinit']) assert.equal(classifyCommand(n), 'deny', n);
  assert.equal(targetStatus('LINE'), 'ok');
  assert.equal(targetStatus('LTSCALE'), 'ok', 'sistem değişkeni komutu (sv_ltscale)');
  assert.equal(targetStatus('3DWALK'), 'missing');
  assert.equal(targetStatus('APPLOAD'), 'ok');
});

// ---------------------------------------------------------------- inceleme düzeltmeleri (u1-3-pgp-fix)
test("şeffaf 'Z \"Nesneleri seçin:\" isteminde: TAŞI bekler, 'Z → E sonrası seçim istemi sürer; Esc de yalnız ZOOM'u kapatır", () => {
  const { ed, prompts, calls } = mkEditor();
  ed.run('M');
  assert.equal(ed.pendingCommand, 'move');
  ed.input("'Z");
  assert.equal(ed.tool?.name, 'zoom'); assert.equal(ed.transStack.length, 1);
  ed.input('E');
  assert.deepEqual(calls.at(-1), ['ext']);
  assert.equal(ed.pendingCommand, 'move', 'TAŞI hâlâ seçim bekliyor');
  assert.equal(ed.tool, null); assert.equal(ed.transStack.length, 0);
  assert.match(prompts.at(-1), /Nesneleri seçin/);
  ed.input("'Z");
  assert.equal(ed.cancel(), true, 'Esc: yalnız şeffaf ZOOM');
  assert.equal(ed.pendingCommand, 'move');
  ed.cancel();
  assert.equal(ed.pendingCommand, null, 'ikinci Esc TAŞI\'yı iptal eder');
});

test("şeffaf 'Z LISP ssget seçiminde: Enter ZOOM'a gider, sonra seçim sürer", async () => {
  const { ed, prompts } = mkEditor();
  const p = ed.askSelection('Nesne seç:');
  ed.input("'Z");
  assert.equal(ed.lispSelect, null, 'seçim askıda');
  ed.enter(); ed.enter(); // ZOOM: Enter gerçek zamanlı, ikinci Enter biter
  assert.ok(ed.lispSelect, 'seçim geri geldi');
  assert.equal(prompts.at(-1), 'Nesne seç:');
  ed.enter();
  assert.deepEqual(await p, []);
});

test("'QC: \"Komuta uygula\" sonucu dış komuta verir (ÇİZGİ ikinci nokta)", async () => {
  const { ed, doc, app } = mkEditor();
  const prev = getHost();
  let built = 0;
  setHost({ app, editor: ed, h: () => ({}), openDlg: () => { built++; return Promise.resolve([15, 25]); } });
  try {
    ed.run('L'); ed.input('0,0');
    const line = ed.tool;
    ed.input("'QC");
    assert.equal(built, 1);
    assert.equal(ed.tool, line, 'diyalog açıkken ÇİZGİ sürer');
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(doc.items.size, 1, 'sonuç ÇİZGİ\'ye girdi oldu');
    const e = doc.items.get(doc.order[0]).e;
    assert.deepEqual([e.endPoint.x, e.endPoint.y], [15, 25]);
    ed.cancel();
  } finally { setHost(prev); }
});

test('UNDEFINE: takma ad reddedilir, bilinmeyen ad reddedilir; liste kaydedilmez (yalnız oturum)', (tc) => {
  const { ed, msgs, app } = mkEditor();
  const prev = getHost(); setHost({ app, editor: ed }); tc.after(() => setHost(prev));
  ed.run('UNDEFINE'); ed.input('Z');
  assert.equal(pgpState.undefined.size, 0); assert.match(lastMsg(msgs), /takma ad/);
  ed.run('Z'); assert.equal(ed.tool?.name, 'zoom', 'Z çalışmaya devam eder'); ed.cancel();
  ed.run('UNDEFINE'); ed.input('YOKBOYLEKOMUT');
  assert.equal(pgpState.undefined.size, 0); assert.match(lastMsg(msgs), /Bilinmeyen komut adı/);
  ed.run('UNDEFINE'); ed.input('LINE');
  assert.ok(pgpState.undefined.has('LINE'));
  const store = new Map([[STORE_UNDEF, '["CIRCLE"]']]);
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  savePgp(storage);
  loadPgp(storage);
  assert.equal(store.has(STORE_UNDEF), false, 'eski kayıt silinir, yenisi yazılmaz');
  assert.deepEqual([...pgpState.undefined], ['LINE'], 'REINIT/yükleme oturumdaki listeye dokunmaz');
  ed.run('REDEFINE'); ed.input('LINE');
  assert.equal(pgpState.undefined.size, 0);
});

test('CAL ve -LAYER ad istemleri: Boşluk metnin parçası, Enter gönderir; seçenek isteminde Boşluk = Enter', (tc) => {
  const { ed, msgs, doc, app } = mkEditor();
  const prev = getHost(); setHost({ app, editor: ed }); tc.after(() => setHost(prev));
  ed.run('CAL');
  assert.equal(spaceSubmits('(2 ', ed.tool), false);
  ed.input('(2 + 3) * 4');
  assert.equal(lastMsg(msgs), '= 20');
  ed.run('-LA');
  assert.equal(spaceSubmits('M ', ed.tool), true, 'seçenek isteminde Boşluk gönderir');
  ed.input('M');
  assert.equal(spaceSubmits('Ana ', ed.tool), false, 'katman adında Boşluk');
  ed.input('Ana Pano');
  assert.equal(ed.currentLayer, 'Ana Pano'); assert.ok(doc.layers.has('Ana Pano'));
  assert.equal(spaceSubmits('N ', ed.tool), true, 'ana isteme dönünce Boşluk yine Enter');
  ed.enter();
});

test('ALIASEDIT "Varsayılana dön" yalnız diyalog tablosunu sıfırlar; İptal canlı takma adları korur', async () => {
  const { app } = mkEditor();
  pgpState.user.KK = 'TRIM'; pgpState.off.add('L');
  const mk = (tag, attrs = {}, ...kids) => {
    const el = { tag, attrs, kids: kids.flat(), value: '', style: {}, textContent: '', onclick: attrs.onclick };
    el.append = (...c) => { el.kids.push(...c.flat()); }; el.replaceChildren = (...c) => { el.kids = c.flat(); }; el.focus = () => {}; el.addEventListener = () => {};
    return el;
  };
  const all = (el) => (el && typeof el === 'object' ? [el, ...(el.kids || []).flatMap(all)] : []);
  const btn = (root, label) => all(root).find((x) => x.tag === 'button' && x.kids.includes(label));
  let root, done;
  const H = { app, h: mk, toast() {}, confirm: async () => true, openDlg: (build) => new Promise((res) => { root = mk('form'); build(root, res, () => {}); done = res; }) };
  const prev = getHost();
  setHost(H);
  try {
    const p = app.aliasDialog();
    await btn(root, 'Varsayılana dön').onclick();
    assert.equal(pgpState.user.KK, 'TRIM', 'canlı tablo değişmedi'); assert.ok(pgpState.off.has('L'));
    btn(root, 'İptal').onclick();
    await p;
    assert.equal(app.aliases.KK, 'TRIM');
    void done;
  } finally { setHost(prev); }
});

test('kaydırma: tıklama (sürüklemesiz) ZOOM Önceki yığınına yazmaz; ilk harekette bir kez yazar; aynı görünüm iki kez yazılmaz', () => {
  const { ed, renderer } = mkEditor();
  renderer.canvas.getBoundingClientRect = () => ({ left: 0, top: 0 });
  renderer.panBy = (dx, dy) => { renderer.view = { ...renderer.view, cx: renderer.view.cx - dx, cy: renderer.view.cy + dy }; };
  ed.canvas = renderer.canvas;
  const ev = (x, y) => ({ button: 1, pointerId: 1, clientX: x, clientY: y, preventDefault() {} });
  ed.onDown(ev(5, 5)); ed.onUp(ev(5, 5));
  assert.equal(ed.viewStack.length, 0, 'tıklama yazmaz');
  ed.onDown(ev(5, 5)); ed.onMove(ev(9, 5)); ed.onMove(ev(12, 5)); ed.onUp(ev(12, 5));
  assert.equal(ed.viewStack.length, 1);
  assert.deepEqual(ed.viewStack[0], { cx: 0, cy: 0, s: 1 });
  ed.pushView(); ed.pushView();
  assert.equal(ed.viewStack.length, 2, 'aynı görünüm bir kez');
});

test('varsayılan acad.pgp: AutoCAD 2025 stok dosyasındaki takma adlar eksiksiz', () => {
  const m = new Map(DEFAULT_PGP);
  const STOCK = {
    DST: 'DIMSTYLE', VP: 'DDVPOINT', '-VP': 'VPOINT', PARTIALOPEN: '-PARTIALOPEN', LEAD: 'LEADER', TM: 'TILEMODE', GCON: 'GEOMCONSTRAINT',
    CSETTINGS: 'CONSTRAINTSETTINGS', CONVTOMESH: 'MESHSMOOTH', SMOOTH: 'MESHSMOOTH', UNCREASE: 'MESHUNCREASE', REFINE: 'MESHREFINE',
    EXTENDSRF: 'SURFEXTEND', FILLETSRF: 'SURFFILLET', CREATESOLID: 'SURFSCULPT', REBUILD: 'CVREBUILD', UNISOLATE: 'UNISOLATEOBJECTS',
    SAVEURL: 'SAVE', OPENURL: 'OPEN', INSERTURL: 'INSERT', DDMODIFY: 'PROPERTIES', DDCHPROP: 'PROPERTIES', DDLMODES: 'LAYER', DDOSNAP: 'OSNAP',
    AAD: 'DBCONNECT', ASE: 'DBCONNECT', DCENTER: 'ADCENTER', JOG: 'DIMJOGGED', LO: '-LAYOUT', ATTE: '-ATTEDIT',
  };
  for (const [a, c] of Object.entries(STOCK)) assert.equal(m.get(a), c, a);
});
