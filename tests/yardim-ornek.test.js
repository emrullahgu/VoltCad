// Yardım penceresi, AutoCAD'den gelenler, örnek çizimler, hızlı tur, açılamayan dosya açıklamaları.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDom, El } from './_minidom.js';
import { CadDocument } from '../src/document.js';
import { SAMPLES, buildSample } from '../src/samples/index.js';
import { auditInstallation } from '../src/autocircuit.js';
import { computeProject, panelEntities, rowIssues } from '../src/panel.js';
import { pageSpec, sheetsForDoc } from '../src/plot/publish.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { shortcutRows, aliasRows, filterRows, commandInfo, findCommands } from '../src/help/shortcuts.js';
import { acadCommands, acadPage, unknownAdvice } from '../src/help/acad.js';
import { howtos, findHowtos, howtoDoc } from '../src/help/howto.js';
import { fileHead, openAdvice, unsupportedAdvice } from '../src/help/openerror.js';
import { scanCommands, buildHelpIndex } from '../tools/build-help-index.mjs';
import { createHelpSearcher } from '../src/agent/tools/help.js';
import { SHORTCUTS } from '../src/ui/menu/spec.js';
import { COMMANDS } from '../src/editor.js';
import { cuiState } from '../src/ext/cui.js';
import { panelProject } from '../src/samples/panel.js';
import { houseSample } from '../src/samples/house.js';
import { pvSample } from '../src/samples/pvplant.js';
import { layoutUnitMm } from '../src/plot/pagesetup.js';
import { migrateVcad, VCAD_VERSION } from '../src/vcad-migrate.js';
import { isTransparentName, isTransparentInput } from '../src/cmdline/transparent.js';
import * as W from '../src/ext/welcome.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cmds = new Set([...scanCommands(ROOT).keys(), ...Object.keys(COMMANDS)]);
const opt = { date: '01.01.2026', iso: '2026-01-01' };
const load = async (id) => { const { name, native } = await buildSample(id, opt); const doc = new CadDocument(); doc.loadNative(structuredClone(native), name); return { doc, native }; };

for (const s of SAMPLES) test(`örnek ${s.id}: belirlenimci, açılır, DXF yazılır, paftalar A3 ve 1:1`, async () => {
  const { doc, native } = await load(s.id);
  const plain = (n) => JSON.stringify(n, (k, v) => (k === 'uid' || k === 'idMap' ? undefined : v)); // her açılış ayrı çizimdir: yalnız UID'ler ve iç kimlikler değişir
  const again = (await buildSample(s.id, opt)).native;
  assert.equal(plain(again), plain(native)); assert.notEqual(again.uid, native.uid);
  assert.ok(doc.items.size > 300);
  const sheets = sheetsForDoc(doc);
  assert.ok(sheets.length >= 2);
  for (const sh of sheets) {
    const { opts } = pageSpec(sh, doc, {});
    assert.deepEqual([opts.paper, opts.scaleN, opts.unitMm], ['A3', 1, 1]); // çizim birimi cm / m iken de
  }
  const dxf = writeDxf2004(doc);
  assert.ok(dxf.includes('AC1018') && !/\b(NaN|undefined)\b/.test(dxf));
});

const issues = (pr) => { const res = computeProject(pr.list, pr.source || null); return pr.list.flatMap((pn) => { const r = res.get(pn.name); assert.ok(r?.rows.length, pn.name); return r.rows.flatMap((x) => rowIssues(pn, x)); }); };
test('konut: denetim temiz; pano: hesap uyarısı yok; GES: bütün modüller dizide', () => {
  const k = houseSample(opt);
  const a = auditInstallation(k.doc, k.panels);
  assert.equal(a.total, 0, JSON.stringify(a));
  assert.deepEqual(issues(k.panels), []);
  assert.deepEqual(issues(panelProject()), []);
  const g = pvSample(opt), used = g.layout.cabling.strings.flatMap((x) => x.modules);
  assert.equal(g.layout.cabling.strings.length, 32);
  assert.equal(new Set(used).size, 448); assert.equal(used.length, 448);
  assert.equal(g.analysis.checks.filter((c) => c.ok === false && c.severity === 'error').length, 0);
});

test('kısayol ve kısaltma listesi çalışan kayıtlardan gelir, aksansız süzülür', () => {
  const rows = shortcutRows([{ combo: 'Ctrl+Shift+K', label: 'Kablo çiz' }], cuiState(), (b) => b.label);
  const find = (c) => rows.find((r) => r.combo === c)?.text;
  assert.equal(find('Ctrl+S'), 'Kaydet');
  assert.ok(find('F1'));
  assert.ok(find('F8')); assert.ok(find('F2'));
  const al = aliasRows((c) => cmds.has(c));
  for (const [a, c] of [['L', 'LINE'], ['TR', 'TRIM'], ['O', 'OFFSET']]) assert.equal(al.find((r) => r.alias === a)?.cmd, c);
  assert.ok(al.every((r) => cmds.has(r.cmd)));
  assert.ok(filterRows(al, 'cizgi').some((r) => r.cmd === 'LINE'));
  assert.equal(filterRows(al, 'zzqqxx').length, 0);
  assert.equal(SHORTCUTS.HELP, 'F1');
});

test('AutoCAD rehberi: önerilen komutlar var; aynı adla var olan komut listelerden kendiliğinden düşer', () => {
  for (const [, v] of acadCommands()) for (const c of v) assert.ok(cmds.has(c), c);
  const now = acadPage((c) => cmds.has(c));
  for (const c of now.missing) assert.ok(!cmds.has(c), c);
  for (const c of ['SPLINEDIT', 'VIEW', 'SLICE', 'RENAME']) assert.ok(cmds.has(c) || now.missing.includes(c), c); // sık kullanılan eksik komut gizlenmez
  const page = fs.readFileSync(path.join(ROOT, 'docs/features/autocadden-gelenler.md'), 'utf8');
  for (const c of now.missing) assert.ok(new RegExp(`\\b${c}\\b`).test(page), `belgede yok: ${c}`);
  for (const [a] of now.rows) for (const c of a.split(', ')) if (!c.includes('(')) assert.ok(!cmds.has(c), c);
  const later = acadPage((c) => cmds.has(c) || c === 'TOLERANCE' || c === 'MLINE' || c === 'BATCHPLOT');
  assert.ok(!later.missing.includes('TOLERANCE'));
  assert.ok(!later.rows.some(([a]) => a === 'MLINE'));
  assert.ok(later.rows.some(([a]) => a === 'SHEETSET'));
  assert.ok(later.rows.some(([a]) => a === 'SAVEAS (DWG)'));
});

test('açılamayan dosya: neden ayrılır, yapılacak iş söylenir', () => {
  const head = (s) => fileHead(new TextEncoder().encode(s).buffer);
  assert.match(openAdvice('a.dwg', fileHead(new ArrayBuffer(0))), /boş/);
  assert.match(openAdvice('a.dwg', head('<!DOCTYPE html><html>')), /web sayfası/);
  assert.match(openAdvice('a.dwg', head('PK\u0003\u0004')), /zip/);
  assert.match(openAdvice('a.vcad', head('PK\u0003\u0004')), /\.bak/);
  assert.match(openAdvice('a.dwg', head('AC1009')), /R14 öncesi/);
  assert.match(openAdvice('a.dwg', head('AC1032')), /RECOVER/);
  assert.match(openAdvice('a.dwg', head('merhaba')), /DWG içeriği taşımıyor/);
  assert.match(openAdvice('a.dxf', head('  0\nSECTION')), /DXF 2000/);
  assert.match(openAdvice('a.dwg', head('AC1.50\0')), /R14 öncesi/); assert.match(openAdvice('a.dwg', head('AC2.10\0')), /R14 öncesi/);
  assert.match(openAdvice('a.dxf', head('AC1032')), /uzantısını \.dwg/);
  assert.match(openAdvice('a.vcad', head('AC1032')), /uzantısını \.dwg/);
  assert.match(openAdvice('a.dwg', head('  0\r\nSECTION')), /uzantısını \.dxf/); assert.match(openAdvice('a.dwg', head('AutoCAD Binary DXF\r\n')), /uzantısını \.dxf/);
  assert.match(openAdvice('a.dxf', head('\ufeff<!DOCTYPE html>')), /web sayfası/);
  assert.throws(() => migrateVcad({ format: 'voltcad', version: VCAD_VERSION + 1 }), (e) => /güncelleyip/.test(openAdvice('a.vcad', head('{"format"'), e)) && !/\.bak/.test(openAdvice('a.vcad', head('{'), e)));
});

test('hızlı tur: adım yapılınca ilerler, Esc ile kapanır, bir kez önerilir', () => {
  const { body } = installDom();
  const store = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } });
  const wrap = new El('div'); wrap.id = 'canvasWrap'; body.append(wrap);
  const h = (tag, a = {}, ...kids) => { const e = new El(tag); for (const [k, v] of Object.entries(a)) if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); e.append(...kids); return e; };
  const H = { h, app: {}, editor: { tool: null }, renderer: { view: { s: 1 } }, modelDoc: { items: new Map() } };
  const card = W.startTour(H);
  assert.deepEqual(W.tourState(), { i: 0, n: 6 });
  assert.equal(document.activeElement, body); // odağı almaz
  W.tourTick(H); assert.equal(W.tourState().i, 0);
  H.modelDoc.items.set(1, {}); W.tourTick(H); assert.equal(W.tourState().i, 1);
  H.renderer.view.s = 2; W.tourTick(H); assert.equal(W.tourState().i, 2);
  H.modelDoc.items.set(2, {}); H.editor.tool = {}; W.tourTick(H); assert.equal(W.tourState().i, 2); // komut sürüyor
  H.editor.tool = null; W.tourTick(H); assert.equal(W.tourState().i, 3);
  card.key('Escape');
  assert.equal(W.tourState(), null); assert.ok(!card.isConnected); assert.equal(store.get(W.TOUR_KEY), '1');
  const ok = { seen: null, recent: 0, automated: false, review: false, startVisible: true, width: 1400 };
  assert.equal(W.shouldOffer(ok), true);
  for (const x of [{ seen: '1' }, { recent: 2 }, { automated: true }, { review: true }, { startVisible: false }, { width: 600 }]) assert.equal(W.shouldOffer({ ...ok, ...x }), false);
});

test('yardım araması aksansız Türkçe ile aynı belgeleri bulur', () => {
  const s = createHelpSearcher(buildHelpIndex({ root: ROOT }));
  const top = (q) => s.search(q).slice(0, 5).map((r) => `${r.file}#${r.section}`);
  for (const [a, b] of [['armatür yerleştir', 'armatur yerlestir'], ['kablo kesiti', 'KABLO KESITI'], ['gerilim düşümü', 'gerilim dusumu'], ['kısayol', 'kisayol'], ['örnek çizim', 'ornek cizim'], ['çizgi kalınlığı', 'cizgi kalinligi']]) {
    assert.ok(top(a).length, a); assert.deepEqual(top(b), top(a), b);
  }
  assert.ok(s.search('ornek cizim').slice(0, 3).some((r) => /ornek-cizimler/.test(r.file)));
  assert.ok(fs.existsSync(path.join(ROOT, 'docs/features/autocadden-gelenler.md')));
});
test('tek hat: bara, tali pano çıkışlarına kadar uzanır', () => {
  const pr = panelProject(), h = 2.5, adp = pr.list[0];
  const { entities } = panelEntities(new CadDocument(), adp, [0, 0], h, pr.list, pr.source);
  const lines = entities.filter((e) => e.type === 'LINE').map((e) => [e.startPoint, e.endPoint]);
  const bus = lines.filter(([a, b]) => a.y === b.y && Math.abs(a.y + h * 22) < 1e-6).flatMap(([a, b]) => [a.x, b.x]);
  const feeders = lines.filter(([a, b]) => a.x === b.x && Math.abs(Math.max(a.y, b.y) + h * 22) < 1e-6).map(([a]) => a.x);
  assert.ok(feeders.length >= adp.circuits.length + 2, String(feeders.length)); // 3 motor + 2 tali pano
  assert.ok(Math.max(...feeders) <= Math.max(...bus));
});
test('tek hat: az çıkışlı panoda bara yazısı besleme hattının üstüne gelmez', () => {
  const pr = panelProject(), h = 2.5, mp = pr.list.find((p) => p.name === 'MP-1');
  const { entities } = panelEntities(new CadDocument(), mp, [0, 0], h, pr.list, pr.source);
  const label = entities.find((e) => e.type === 'TEXT' && e.text.startsWith('L1-L2-L3')), y = label.startPoint.y;
  const feed = entities.find((e) => e.type === 'LINE' && e.startPoint.x === e.endPoint.x && Math.max(e.startPoint.y, e.endPoint.y) > y && Math.min(e.startPoint.y, e.endPoint.y) < y);
  assert.ok(label.startPoint.x > feed.startPoint.x);
});
test('nasıl yapılır: komutlar kayıtlı, belge güncel, aksansız ve ekli sözcükle bulunur', () => {
  const menuCmds = fs.readFileSync(path.join(ROOT, 'src/ext/menus.js'), 'utf8'); // def([...]) kayıtlarını scanCommands okumaz
  for (const x of howtos()) {
    assert.ok(x.steps.length >= 2 && x.cmds.length);
    for (const c of [...x.cmds, ...x.steps.join(' ').match(/\b[A-Z]{5,}\b/g) || []]) assert.ok(cmds.has(c) || menuCmds.includes(`'${c}'`), c);
  }
  assert.equal(fs.readFileSync(path.join(ROOT, 'docs/features/nasil-yapilir.md'), 'utf8').replace(/\r\n/g, '\n'), howtoDoc(), 'node tools/build-help-index.mjs');
  assert.deepEqual(findHowtos('sembolleri devreye baglama').map((x) => x.cmds[0]), ['DEVRE']);
  assert.ok(findHowtos('gerilim dusumu nasil hesaplanir').some((x) => x.cmds[0] === 'GERILIMDUSUMU')); // fazladan sözcük
  assert.equal(findHowtos('kablo zzqqxx').length, 0);
  assert.equal(findHowtos('zzqqxx').length, 0); assert.equal(findHowtos('').length, 0);
});
test('F1: sürmekte olan komutun adları ve menü adı', () => {
  const a = commandInfo('trim', [COMMANDS]);
  assert.equal(a.names[0], 'TRIM'); assert.ok(a.names.includes('TR')); assert.equal(a.text, 'Kırp');
  assert.equal(commandInfo(null, [COMMANDS]), null); assert.equal(commandInfo('gc:x', [COMMANDS]), null);
});
test('yardım penceresi: dört sekme çizilir; komut sürerken adı ve arama düğmesi görünür, komut iptal olmaz', async () => {
  installDom();
  const { setHost } = await import('../src/ext-api.js');
  const { openHelp } = await import('../src/ext/help.js');
  const h = (tag, a = {}, ...kids) => { const e = new El(tag); for (const [k, v] of Object.entries(a)) if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); e.append(...kids.filter((x) => x != null)); return e; };
  let f, ran = null;
  const editor = { tool: { name: 'trim', prompt: 'Kesme kenarı' }, run: (c) => { ran = c; } };
  setHost({ h, app: {}, editor, openDlg: (build) => { f = new El('form'); build(f, () => {}, () => {}); return f; } });
  openHelp();
  assert.match(f.textContent, /TRIM/); assert.match(f.textContent, /Kesme kenarı/);
  assert.equal(ran, null); assert.equal(editor.tool.name, 'trim');
  const tabs = f.querySelectorAll('button').filter((b) => b.getAttribute('role') === 'tab');
  assert.equal(tabs.length, 4);
  for (const [i, re] of [[1, /Sembolleri devreye bağla/], [2, /Ctrl\+S/], [3, /DWGSAVEBACK/]]) { tabs[i].click(); assert.match(f.textContent, re); }
  // arama düğmesi süren komutu iptal etmez: şeffaf girdi olarak verilir
  let typed = null; editor.input = (x) => { typed = x; }; tabs[0].click();
  const press = (re) => f.querySelectorAll('button').find((b) => re.test(b.textContent)).click();
  press(/Yardımda ara…/); assert.equal(typed, "'helpsearch"); assert.equal(ran, null);
  press(/Örnek çizimler/); assert.equal(ran, 'sample');
  assert.ok(isTransparentName('help'));
  editor.tool = null; editor.pendingCommand = 'move'; openHelp(); assert.match(f.textContent, /Etkin komut: MOVE/); // "Nesneleri seçin" istemi
  editor.pendingCommand = null; openHelp(); assert.doesNotMatch(f.textContent, /Etkin komut/);
  typed = null; press(/Yardımda ara…/); assert.equal(typed, null); assert.equal(ran, 'helpsearch');
});
test('pafta birimi: inç sayfa ayarı mm çizimde de geçerli; mm boyutlu paftada 72 = 0 kodu yok sayılır', () => {
  const D = (units, w, h, u) => ({ units, layouts: [{ name: 'P', min: { x: 0, y: 0 }, max: { x: w, y: h } }], _pageSetups: u ? { v: 1, named: {}, current: { P: { units: u } } } : undefined });
  assert.equal(layoutUnitMm(D(4, 17, 11, 'in'), 'P'), 25.4);
  assert.equal(layoutUnitMm(D(4, 420, 297, 'in'), 'P'), 1);
  assert.equal(layoutUnitMm(D(5, 420, 297), 'P'), 1); assert.equal(layoutUnitMm(D(1, 17, 11), 'P'), 25.4); assert.equal(layoutUnitMm(D(1, 420, 297), 'P'), 1);
});
test('pafta birimi: güncellenmemiş sınırlı (12 × 9) A3 mm pafta inç çizimde de A3 ve 1:1 yayınlanır; inç pafta inç kalır', () => {
  const page = (w, h, units) => {
    const doc = new CadDocument(); doc.units = 1;
    const L = (a, b, c, d) => ({ type: 'LINE', layer: '0', startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
    doc.layouts.push({ name: 'P', tab: 1, min: { x: 0, y: 0 }, max: { x: 12, y: 9 }, viewports: [], entities: [L(0, 0, w, 0), L(w, 0, w, h)] });
    if (units) doc._pageSetups = { v: 1, named: {}, current: { P: { units } } };
    const { opts } = pageSpec(sheetsForDoc(doc)[0], doc, {});
    return [opts.paper, opts.landscape, opts.scaleN, opts.unitMm];
  };
  assert.deepEqual(page(420, 297, 'mm'), ['A3', true, 1, 1]);
  assert.deepEqual(page(420, 297), ['A3', true, 1, 1]);
  assert.deepEqual(page(17, 11, 'in'), ['A2', true, 1, 25.4]); // 431,8 × 279,4 mm
  assert.deepEqual(page(17, 11), ['A2', true, 1, 25.4]);
});
test('desteklenmeyen uzantı: .bak / .sv$ / .dwt içeriğine göre yeni uzantı söylenir', () => {
  const adv = (name, s) => unsupportedAdvice(name, fileHead(new TextEncoder().encode(s).buffer));
  assert.match(adv('pano.bak', 'AC1032\0'), /uzantısını \.dwg/); assert.match(adv('a.dwt', 'AC1027\0'), /uzantısını \.dwg/);
  assert.match(adv('pano.dxf.bak', '  0\nSECTION'), /uzantısını \.dxf/);
  const native = JSON.stringify(new CadDocument().toNative({}));
  assert.match(adv('pano.vcad.bak', native), /uzantısını \.vcad/); assert.match(adv('pano.vcad.bak', 'PK\u0003\u0004'), /uzantısını \.vcad/);
  assert.equal(adv('a.xyz', 'merhaba'), ''); assert.equal(adv('a.zip', 'PK\u0003\u0004'), ''); assert.equal(unsupportedAdvice('a.xyz', fileHead(new ArrayBuffer(0))), '');
});
test('Enter / Boşluk: kısayol aramasında pencere kapanmaz, tur kartında son komut yinelenmez', async () => {
  installDom();
  const { setHost } = await import('../src/ext-api.js');
  const { openHelp } = await import('../src/ext/help.js');
  const h = (tag, a = {}, ...kids) => { const e = new El(tag); for (const [k, v] of Object.entries(a)) if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); e.append(...kids.filter((x) => x != null)); return e; };
  let f; const H = { h, app: {}, editor: { tool: null }, modelDoc: { items: new Map() }, openDlg: (build) => { f = new El('form'); build(f, () => {}, () => {}); return f; } };
  setHost(H); openHelp('keys');
  const q = f.querySelectorAll('input')[0];
  assert.ok(q.key('Enter').defaultPrevented); assert.ok(!q.key('a').defaultPrevented);
  const card = W.startTour(H), next = card.querySelectorAll('button').at(-1);
  assert.ok(next.key('Enter').stopped); assert.ok(next.key(' ').stopped); assert.ok(!next.key('l').stopped); // yazılan harf komut satırına gider
  W.stopTour();
});
test('AutoCAD rehberi: PRESSPULL için önerilen komut gerçekten katı üretir', async () => {
  const { registry } = await import('../src/ext-api.js');
  await import('../src/ext/solid3d.js');
  const [, v] = acadCommands().find(([a]) => a === 'PRESSPULL');
  assert.deepEqual(v.map((c) => registry.commands[c]), ['solidExtrude']); // EXTRUDE kalınlık / 3DFACE ağıdır
});
test('yardım araması temel komutları bulur: ad, kısaltma, Türkçe iş adı (aksansız da)', () => {
  const known = (c) => cmds.has(c), first = (q) => findCommands(q, known)[0]?.cmd;
  for (const [q, c] of [['LINE', 'LINE'], ['l', 'LINE'], ['tr', 'TRIM'], ['çizgi', 'LINE'], ['geri al', 'U'], ['kırp', 'TRIM'], ['kirp', 'TRIM'], ['döndür', 'ROTATE'], ['DONDUR', 'ROTATE'], ['kopyala', 'COPY'], ['daire ciz', 'CIRCLE']]) assert.equal(first(q), c, q);
  assert.ok(findCommands('LINE', known)[0].aliases.includes('L'));
  assert.deepEqual(findCommands('zzqqxx', known), []); assert.deepEqual(findCommands('', known), []);
  assert.deepEqual(findCommands('LINE', () => false), []); // çalışmayan komut önerilmez
});
test("'? şeffaf yardımdır; tırnaksız ? ve LISP alıntısı değil", () => {
  assert.ok(isTransparentInput("'?")); assert.ok(isTransparentInput("'_?")); assert.ok(isTransparentInput("'HELP"));
  for (const s of ['?', "'", "'(a b)", "'??"]) assert.ok(!isTransparentInput(s), s);
});
test('bilinmeyen komut: AutoCAD karşılığı ya da yokluğu söylenir; var olan komutta ek yok', () => {
  const known = (c) => cmds.has(c);
  assert.match(unknownAdvice('OOPS', known), /OOPS yerine U kullanın/); assert.match(unknownAdvice('mline', known), /PLINE, OFFSET/);
  assert.match(unknownAdvice('VPCLIP', known), /karşılığı yoktur/);
  assert.equal(unknownAdvice('LINE', known), ''); assert.equal(unknownAdvice('ZZZ', known), '');
  assert.equal(unknownAdvice('MLINE', (c) => known(c) || c === 'MLINE'), '');
});
test('nasıl yapılır: çekirdeğin doğrudan işlediği PDFIMPORT düğmesi de görünür', async () => {
  installDom();
  const { setHost, registry } = await import('../src/ext-api.js');
  const { openHelp } = await import('../src/ext/help.js');
  const h = (tag, a = {}, ...kids) => { const e = new El(tag); for (const [k, v] of Object.entries(a)) if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); e.append(...kids.filter((x) => x != null)); return e; };
  let f, ran = null; setHost({ h, app: {}, editor: { tool: null, run: (c) => { ran = c; } }, openDlg: (build) => { f = new El('form'); build(f, () => {}, () => {}); return f; } });
  openHelp('howto');
  const b = f.querySelectorAll('button').find((x) => x.textContent === 'PDFIMPORT');
  assert.ok(b); b.click(); assert.equal(ran, 'PDFIMPORT');
  assert.match(registry.unknownAdvice('OOPS'), /U kullanın/);
});
test('komut satırı: OOPS / ML karşılığını, tanınmayan ad F1 yolunu söyler; yazım önerisi sürer', async () => {
  const { body } = installDom();
  for (const [tag, id] of [['input', 'cmdInput'], ['form', 'cmdForm']]) { const e = new El(tag); e.id = id; body.append(e); }
  const { setHost, registry } = await import('../src/ext-api.js');
  await import('../src/ext/help.js'); await import('../src/ext/cmdline.js');
  const { Editor } = await import('../src/editor.js');
  const said = [], say = (m) => said.push(m), doc = new CadDocument();
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, request() {}, requestOverlay() {} };
  const app = { renderer, doc, message: say, prompt() {}, onTool() {} };
  const editor = new Editor(app), h = (tag, a = {}, ...kids) => { const e = new El(tag); e.append(...kids.filter((x) => x != null)); return e; };
  setHost({ h, app, editor, doc, modelDoc: doc, renderer, toast: say, menu: [], openDlg: () => null });
  const last = (c) => { said.length = 0; editor.run(c); return said.at(-1); };
  assert.equal(editor.__cmdlineWrapped, true);
  assert.match(last('OOPS'), /Bilinmeyen komut: "OOPS"\. OOPS yerine U kullanın/);
  assert.match(last('ML'), /"MLINE"\. MLINE yerine PLINE, OFFSET/);
  assert.match(last('VPCLIP'), /karşılığı yoktur/);
  assert.match(last('QWXZKJ'), /F1'e basın/);
  assert.match(last('CIRLCE'), /Bunu mu demek istediniz: CIRCLE/);
  const keep = registry.unknownAdvice; delete registry.unknownAdvice; // web görüntüleyici: yardım penceresi yok
  assert.equal(last('QWXZKJ'), 'Bilinmeyen komut: "QWXZKJ"'); registry.unknownAdvice = keep;
});
