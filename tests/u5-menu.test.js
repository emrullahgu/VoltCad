// Ü5.4 — Menü çubuğu, şerit, bağlamsal sekmeler: her öğe var olan bir komuttur, her palet menüden açılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const EXT_DIR = new URL('../src/ext/', import.meta.url);
for (const f of fs.readdirSync(EXT_DIR).filter((x) => x.endsWith('.js') && x !== '_ornek.js')) await import(new URL(f, EXT_DIR));
const { registry, setHost, getSysvar, setSysvar } = await import('../src/ext-api.js');
const { Editor, resolveCommand, isKnownCommand } = await import('../src/editor.js');
const { CadDocument } = await import('../src/document.js');
const { MENUS, RIBBON, CONTEXT, SHORT_LABELS, HELP, SHORTCUTS, COMMAND_MODULES } = await import('../src/ui/menu/spec.js');
const M = await import('../src/ui/menu/model.js');
const { menuModel, menuItemsOf, runCommand, contextFields, currentContext, searchMenu } = await import('../src/ext/menus.js');
const { PALETTES, buildCatalog } = await import('../src/ui/dock/palettes.js');
const { layerMenu } = await import('../src/ui/menu/layermenu.js');
const { cmdIcon } = await import('../src/ui/menu/icons.js');
const { isTransparentName } = await import('../src/cmdline/transparent.js');

const m = menuModel();
const key = (c) => String(resolveCommand(c));
/** iç komut adları: menü öğelerinden gelen run çağrıları */
function flat(items, out = []) { for (const it of items) { if (it === '-') continue; if (it.items) flat(it.items, out); else out.push(it); } return out; }

function world() {
  const doc = new CadDocument();
  doc.addLayer('KABLO'); doc.addLayer('KILITLI'); doc.layers.get('KILITLI').locked = true;
  const calls = [], msgs = [];
  const renderer = { canvas: { style: {}, addEventListener() {}, setPointerCapture() {}, focus() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, requestOverlay() {}, request() {}, zoomExtents() {}, zoomAt() {}, scale: 1, toWorld: (x, y) => [x, y], toScreen: (x, y) => [x, y], w: 100, h: 100 };
  const app = {
    renderer, doc, onSelection() {}, message: (s) => msgs.push(String(s)), prompt() {}, onTool() {}, inLayout: false, aliases: {}, showTab: (n) => calls.push('tab:' + n),
    fileOps: Object.fromEntries(['open', 'new', 'qsave', 'saveas', 'close', 'importDialog', 'saveVcad', 'saveR12', 'svg', 'png', 'print', 'info'].map((k) => [k, (...a) => calls.push(k + (a.length ? ':' + a[0] : ''))])),
  };
  const ed = new Editor(app);
  const h = (tag, a = {}, ...k) => ({ tag, a, k, style: {}, setAttribute(n, v) { a[n] = v; }, append(...x) { k.push(...x); }, get value() { return a.value; } });
  setHost({ app, editor: ed, renderer, get doc() { return ed.doc; }, modelDoc: doc, h, toast: (s) => msgs.push(String(s)), project: () => ({}) });
  return { doc, ed, app, calls, msgs, h };
}

test('her menü, şerit ve bağlamsal sekme öğesi var olan bir komuttur', () => {
  const bad = [];
  m.each((c, it, path) => { if (!m.exists(c)) bad.push(`${path.join(' > ')}: ${c}`); });
  for (const tab of [...RIBBON, ...CONTEXT]) for (const p of tab.panels) for (const i of p.items) if (!m.exists(M.cmdOf(i))) bad.push(`${tab.id}/${p.id}: ${i}`);
  for (const g of COMMAND_MODULES) for (const c of g.items) if (!m.exists(c)) bad.push(`modül ${g.id}: ${c}`);
  for (const [n, o] of Object.entries({ SHORT_LABELS, HELP, SHORTCUTS })) for (const c of Object.keys(o)) if (!m.exists(c)) bad.push(`${n}: ${c}`);
  assert.deepEqual(bad, []);
});

test('hiçbir menü öğesi etiketsiz değil; aynı menüde aynı komut yinelenmez', () => {
  const none = [];
  m.each((c) => { if (m.label(c) === c && c !== 'PLC') none.push(c); });
  assert.deepEqual(none, []);
  for (const menu of MENUS) for (const it of menu.items) if (it.items) { const L = it.items.filter((x) => x !== '-').map(M.cmdOf).filter(Boolean); assert.equal(new Set(L).size, L.length, it.label); }
});

test('eklentilerin kaydettiği her menü ve dışa aktarma öğesinin menüde yeri var', () => {
  assert.deepEqual(m.rest().map((x) => x.label), [], 'src/ui/menu/spec.js MENUS içine ekleyin (yoksa Araçlar > Diğer altında kalır)');
  assert.deepEqual(m.rest(registry.exportItems).map((x) => x.label), []);
});

test('sonradan gelen eklentinin öğesi Diğer altında görünür', () => {
  const items = [{ label: 'Yeni eklenti', run() {} }, { label: 'Çizgi', kbd: 'LINE', run() {} }];
  assert.deepEqual(m.rest(items).map((x) => x.label), ['Yeni eklenti']);
});

test('her palet ve her eklenti sekmesi Pencere > Paletler menüsünden kendi komutuyla açılır', () => {
  const w = world();
  const tabs = [...Object.keys(PALETTES), ...registry.tabs.map((x) => 'x-' + x.key)].filter((v, i, a) => a.indexOf(v) === i).map((id) => ({ id, label: id }));
  const seen = flat(M.paletteMenu(tabs, { run: runCommand }));
  const ids = new Set(seen.map((x) => x.id.slice(2)));
  for (const { id } of tabs) {
    if (id === 'x-modules') { assert.ok(m.placed.has(key('MODULLER'))); continue; }
    const c = id === 'cmd' ? 'COMMANDLINE' : M.paletteCommand(id);
    assert.ok(ids.has(c), `${id} menüde yok`);
    assert.ok(isKnownCommand(key(c)), `${c} komutu yok`);
    assert.ok(isTransparentName(key(c)), `${c} süren komutu kesmemeli`);
    if (id === 'cmd') continue;
    w.calls.length = 0;
    seen.find((x) => x.id === 'm:' + c).run();
    assert.deepEqual(w.calls, ['tab:' + id]);
  }
  assert.ok(MENUS.find((x) => x.id === 'window').items.some((x) => x.dynamic === 'palettes'));
});

test('menü öğesi komut motorundan geçer: son komut olur, süren komut palet açılınca kesilmez', () => {
  const w = world();
  const items = flat(menuItemsOf(MENUS.find((x) => x.id === 'draw').items));
  items.find((x) => x.id === 'm:LINE').run();
  assert.equal(w.ed.tool?.name, 'line'); assert.equal(w.ed.lastCommand, 'line');
  w.ed.input('0,0');
  runCommand('PALET_PROPS');
  assert.equal(w.ed.tool?.name, 'line', 'ÇİZGİ sürüyor'); assert.deepEqual(w.calls, ['tab:props']);
  runCommand('CIRCLE');
  assert.equal(w.ed.tool?.name, 'circle', 'çizim komutu ise öncekinin yerine geçer');
  w.ed.cancel(true);
});

test('dosya komutları uygulama işlevlerini çağırır', () => {
  const w = world();
  for (const [c, r] of [['PNGOUT', 'png:false'], ['PNGVIEW', 'png:true'], ['SVGOUT', 'svg'], ['DXFR12OUT', 'saveR12'], ['VCADOUT', 'saveVcad'], ['VCADIN', 'importDialog:.vcad'], ['COORDIN', 'importDialog:.csv,.txt'], ['QPRINT', 'print'], ['DWGINFO', 'info'], ['GERILIMDUSUMU', 'tab:calc']]) {
    w.calls.length = 0; runCommand(c); assert.deepEqual(w.calls, [r], c);
  }
});

test('menü öğelerinde komut adı ve kısayol yazar; işaretler ve ayraçlar düzgün', () => {
  const file = menuItemsOf(MENUS[0].items);
  assert.equal(file.find((x) => x.id === 'm:QSAVE').kbd, 'QSAVE  Ctrl+S');
  assert.notEqual(file.at(-1), '-'); assert.notEqual(file[0], '-');
  for (const menu of MENUS) { const L = menuItemsOf(menu.items); L.forEach((x, i) => assert.ok(!(x === '-' && L[i + 1] === '-'))); }
  const dis = M.createModel({ menu: [], resolve: resolveCommand, known: isKnownCommand }).menuItems(['LINE', 'ZOOM'], { run() {}, disabled: (c) => c === 'LINE' });
  assert.deepEqual(dis.map((x) => !!x.disabled), [true, false]);
  assert.equal(M.createModel({ menu: [], web: true, resolve: resolveCommand, known: isKnownCommand }).shortcut('PROPERTIES'), 'Alt+1');
});

test('ipucu: ad, komut, kısa yardım, kısayol', () => {
  const c = m.tip('PASTECLIP');
  assert.equal(c.cmd, 'PASTECLIP'); assert.equal(c.key, 'Ctrl+V'); assert.ok(c.name);
  assert.ok(m.tip('LINE').help.length > 10);
  assert.equal(m.publicName('line'), 'LINE');
  // şeritteki her düğmenin adı var ve komut adının kendisi değil
  for (const tab of m.ribbon()) for (const p of tab.panels) for (const i of p.items) { assert.ok(i.label && i.label.length <= 34, `${i.cmd}: ${i.label}`); assert.ok(/<svg/.test(cmdIcon(i.cmd, i.label))); }
});

test('arama: Türkçe ad, takma ad ve menüdeki yer', () => {
  world();
  const r = searchMenu('kısa devre');
  assert.ok(r.some((x) => key(x.cmd) === key('KISADEVRE') && /Hesap/.test(x.path)), JSON.stringify(r.slice(0, 5).map((x) => [x.cmd, x.path])));
  assert.equal(key(searchMenu('PL')[0].cmd), 'pline');
});

test('modüller: paletsiz elektrik modülleri gruplu', () => {
  const x = m.modules();
  assert.ok(x.items.length > 40);
  for (const g of x.groups) assert.ok(x.items.some((i) => i.group === g.id), g.label);
  assert.equal(new Set(x.items.map((i) => key(i.cmd))).size, x.items.length);
});

test('bağlamsal sekme: tür, dizi / tablo / dış referans önceliği, karışık seçim, durumlar', () => {
  const T = { array: (e) => e.arr, table: (e) => e.tab, xref: (e) => e.x };
  const f = (...e) => M.contextFor({ ents: e, tests: T });
  assert.deepEqual(f({ type: 'HATCH' }), ['ctx-hatch']);
  assert.deepEqual(f({ type: 'TEXT' }, { type: 'MTEXT' }), ['ctx-text']);
  assert.deepEqual(f({ type: 'INSERT', arr: 1 }), ['ctx-array']);
  assert.deepEqual(f({ type: 'INSERT', tab: 1 }), ['ctx-table']);
  assert.deepEqual(f({ type: 'INSERT', x: 1 }), ['ctx-xref']);
  assert.deepEqual(f({ type: 'INSERT' }, { type: 'INSERT', arr: 1 }), ['ctx-block']);
  assert.deepEqual(f({ type: 'IMAGE' }), ['ctx-image']);
  assert.deepEqual(f({ type: 'HATCH' }, { type: 'LINE' }), []);
  assert.deepEqual(M.contextFor({ states: { bedit: true, layout: true } }), ['ctx-bedit', 'ctx-layout']);
});

test('bağlamsal alanlar gerçek seçimde çalışır: tek geri alma adımı, kilitli katman korunur', () => {
  const { doc, ed, msgs } = world();
  const text = (layer, x) => ({ type: 'TEXT', layer, text: 'A', textHeight: 2.5, rotation: 0, startPoint: { x, y: 0 }, colorIndex: 256 });
  const [a] = doc.addEntities('ekle', [text('KABLO', 0)]);
  const [b] = doc.addEntities('ekle', [text('KILITLI', 9)]);
  ed.sel.add(a); ed.sel.add(b);
  assert.deepEqual(currentContext(), ['ctx-text']);
  const groups = contextFields(m.contextTab('ctx-text'));
  const hRow = groups.flatMap((g) => g.rows).find((r) => r.node.a['data-key'] === 'height');
  assert.ok(hRow);
  const n = doc.undoStack.length;
  hRow.node.a.value = '5'; hRow.node.a.onchange();
  assert.equal(doc.items.get(a).e.textHeight, 5); assert.equal(doc.items.get(b).e.textHeight, 2.5);
  assert.equal(doc.undoStack.length, n + 1); assert.ok(msgs.some((s) => /kilitli/.test(s)));
  doc.undo();
  assert.equal(doc.items.get(a).e.textHeight, 2.5);
  setSysvar('RIBBONCONTEXTSELLIM', 1); assert.deepEqual(currentContext(), []);
  setSysvar('RIBBONCONTEXTSELLIM', 2500); setSysvar('RIBBONCONTEXTSELECT', 0); assert.deepEqual(currentContext(), []);
  setSysvar('RIBBONCONTEXTSELECT', 1);
});

test('bağlamsal sekmelerin alan anahtarları Özellikler kaydında var', async () => {
  const { defsFor } = await import('../src/props/registry.js');
  for (const c of CONTEXT) for (const ty of c.types || []) {
    if (ty === 'ACAD_TABLE' || ty === 'POLYLINE' || ty === 'MULTILEADER') continue;
    const keys = new Set(defsFor(ty).map((d) => d.key));
    for (const [, , ks] of c.fields || []) assert.ok(ks.some((k) => keys.has(k)), `${c.id} ${ty}: ${ks}`);
  }
});

test('katman satırı sağ tık menüsü -LAYER ile çalışır', () => {
  const { doc, ed } = world();
  const run = (name, label) => { const it = layerMenu(ed, name).find((x) => x.label === label); assert.ok(it && !it.disabled, label); it.run(); };
  run('KABLO', 'Kapat'); assert.equal(doc.layers.get('KABLO').off, true); assert.equal(ed.tool, null);
  run('KABLO', 'Aç'); assert.equal(doc.layers.get('KABLO').off, false);
  run('KABLO', 'Dondur'); assert.equal(doc.layers.get('KABLO').frozen, true);
  run('KABLO', 'Çöz'); run('KABLO', 'Geçerli yap'); assert.equal(ed.currentLayer, 'KABLO');
  run('KILITLI', 'Kilidi aç'); assert.equal(doc.layers.get('KILITLI').locked, false);
  run('KABLO', 'Yalnız bu katmanı göster'); assert.equal(doc.layers.get('KABLO').off, false); assert.equal(doc.layers.get('KILITLI').off, true);
  // süren komut kesilmez
  ed.run('LINE'); ed.input('0,0'); run('KABLO', 'Kilitle');
  assert.equal(doc.layers.get('KABLO').locked, true); assert.equal(ed.tool?.name, 'line'); ed.cancel(true);
  doc.addLayer('A*'); assert.equal(layerMenu(ed, 'A*')[0].disabled, true, 'joker içeren ad kalıp sayılmasın');
  assert.deepEqual(layerMenu(ed, 'YOK'), []);
});

test('şerit durumu: bozuk kayıt, küçük ekran, döngü; değişkenler', () => {
  assert.equal(M.normalizeState(null).rib, 'full'); assert.equal(M.normalizeState('x', { height: 700 }).rib, 'tabs');
  assert.deepEqual(M.normalizeState({ rib: 'closed', last: 'closed', hiddenTabs: [1, 'pv', 'pv'], tab: 5 }), { v: 1, rib: 'closed', last: 'full', tab: 'home', hiddenTabs: ['pv'], hiddenPanels: [], toolbar: true });
  assert.deepEqual(['full', 'panels', 'tabs', 'closed'].map(M.nextState), ['panels', 'tabs', 'full', 'full']);
  assert.equal(getSysvar('MENUBAR'), 1); assert.equal(getSysvar('TOOLTIPS'), 1); assert.throws(() => setSysvar('MENUBAR', 3)); assert.throws(() => setSysvar('TOOLTIPDELAY', -1));
  assert.equal(getSysvar('RIBBONSTATE'), 0);
});

test('etiket ayıklama', () => {
  for (const [l, v] of [['Cihaz kataloğu — CATALOG / KATALOG', 'Cihaz kataloğu'], ['Blok sayımı — COUNT / SAY', 'Blok sayımı'], ['Etki analizi — ETKI / IMPACT', 'Etki analizi'], ['3B baskı — STL / 3MF…', '3B baskı — STL / 3MF…']]) assert.equal(M.cleanLabel(l), v);
  assert.equal(M.cleanLabel('Tel listesi — TELLISTESI'), 'Tel listesi'); assert.equal(M.cleanLabel('Alan (FIELD)…'), 'Alan…'); assert.equal(M.cleanLabel('Sonuç (CSV)…'), 'Sonuç (CSV)…');
  assert.equal(M.labelCommand('Tel listesi — TELLISTESI'), 'TELLISTESI');
  assert.ok(buildCatalog([{ id: 'x-sc2', label: 'x' }]).size);
});

test('kullanıcı kısaltması menü komutunu örtmez', () => {
  const { ed, app } = world();
  app.aliases = { ZE: 'LINE', RECTANG: 'CIRCLE' };
  runCommand('ZE'); assert.equal(ed.tool ?? null, null); runCommand('RECTANG'); assert.notEqual(ed.tool?.name, 'circle'); assert.ok(ed.tool); ed.cancel(true);
});

test('LISP metin isteminde menü ve katman menüsü yanıt yazmaz; komut şeffaf çalışır', () => {
  const { doc, ed } = world(), got = [], ask = { name: 'lispask', prompt: '?', onValue: (s) => { got.push(s); return true; }, finish() {} };
  ed.tool = ask; runCommand('ZOOMIN'); assert.equal(ed.tool, ask);
  layerMenu(ed, 'KABLO').find((x) => x.label === 'Kapat').run();
  assert.deepEqual(got, []); assert.equal(ed.tool, ask); assert.equal(doc.layers.get('KABLO').off, true);
});

test('katman menüsü: şeffaf komut başlayamazsa yanıtlar süren komuta gitmez; nokta isteminde seçim kapalı', () => {
  const { doc, ed } = world();
  ed.run('LINE'); ed.input('0,0');
  assert.equal(layerMenu(ed, '0').find((x) => /seç$/.test(x.label)).disabled, true);
  for (let i = 0; i < 4; i++) ed.input("'-LAYER");
  const top = ed.tool; layerMenu(ed, 'KABLO').find((x) => x.label === 'Kapat').run();
  assert.equal(ed.tool, top); assert.equal(ed.transStack.length, 4); assert.ok(!doc.layers.get('KABLO').off);
});

test('yalnız bu katmanı göster: katman geçerli yapılır (yeni nesne görünmez katmana çizilmez), donmuşsa çözülür', () => {
  const { doc, ed } = world(); doc.layers.get('KABLO').frozen = true;
  layerMenu(ed, 'KABLO').find((x) => x.label === 'Yalnız bu katmanı göster').run();
  const L = doc.layers.get(ed.currentLayer); assert.equal(L.name, 'KABLO'); assert.ok(!L.off && !L.frozen); assert.equal(doc.layers.get('0').off, true); assert.equal(ed.tool, null);
});

test('grup seçimi işareti gerçek durumu gösterir', () => {
  world(); const it = () => flat(menuItemsOf(MENUS.find((x) => x.id === 'tools').items)).find((x) => x.id === 'm:PICKSTYLE').checked;
  const a = it(); runCommand('PICKSTYLE'); assert.equal(it(), !a); runCommand('PICKSTYLE'); assert.equal(it(), a);
});

test('Çince / Japonca parantezli etiketten komut ayıklanır', () => {
  assert.equal(M.labelCommand('注释比例（CANNOSCALE）'), 'CANNOSCALE'); assert.equal(M.cleanLabel('注释比例（CANNOSCALE）'), '注释比例');
  assert.equal(M.labelCommand('导入（XLSX/PDF）— FIYATAL'), 'FIYATAL'); assert.equal(M.cleanLabel('导入（XLSX/PDF）— FIYATAL'), '导入（XLSX/PDF）'); assert.equal(M.cleanLabel('报告（XLSX）'), '报告（XLSX）');
});
