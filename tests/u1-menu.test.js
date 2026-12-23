// Ü1.9 (ürünleşme planı §8.1): tuval bağlam menüleri (SHORTCUTMENU: varsayılan / düzenleme / komut kipi, süreye bağlı
// sağ tık), Seçenekler › Sağ tık özelleştirme bitleri, durum çubuğu (AutoCAD sırası, ☰ özelleştirme, OSNAP listesi).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { SYSVARS } from '../src/sysvars.js';
import { SHORTCUTMENU_DEFAULT, SCM, rightClickAction } from '../src/cmdkeys.js';
import { menuMode, buildCanvasMenu, recentInputs, tidy, commandLabel, commandDisplayName, rmbFromBits, bitsFromRmb, SNAP_OVERRIDES } from '../src/cmdline/ctxmenu.js';
import { STATUS_ITEMS, orderStatus, loadStatusPrefs, saveStatusPrefs, isVisible, setVisible, osnapMenuModel, toggleOsnapBit, STATUS_PREF_KEY } from '../src/cmdline/statusbar.js';
import { menuContext, runAct } from '../src/ext/ctxmenu.js';
import { registry, setHost, registerCommand, registerAction } from '../src/ext-api.js';
import { parseOverride } from '../src/snaps.js';

const line = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });
function mkEditor(doc = new CadDocument()) {
  const renderer = {
    canvas: { addEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-10, -10, 110, 70], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y],
    request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const msgs = [], prompts = [];
  const app = { renderer, doc, message: (m, err) => msgs.push([m, !!err]), prompt: (p) => prompts.push(p), onTool() {} };
  const ed = new Editor(app);
  return { ed, doc, app, msgs, prompts };
}
const flat = (items) => items.flatMap((it) => (it === '-' ? [] : [it, ...(it.items ? flat(it.items) : [])]));
const byId = (items, id) => flat(items).find((it) => it.id === id);
const ids = (items) => items.map((it) => (it === '-' ? '-' : it.id));
const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };

// ---------------------------------------------------------------- menü türü ve varsayılan
test('SHORTCUTMENU varsayılanı AutoCAD gibi 11; menü türü boşta/seçimde/komutta', () => {
  assert.equal(SHORTCUTMENU_DEFAULT, 11);
  assert.equal(SYSVARS.entry('SHORTCUTMENU').default ?? SYSVARS.entry('SHORTCUTMENU').init, 11);
  assert.equal(rightClickAction(11, {}), 'menu', 'boşta: varsayılan menü');
  assert.equal(rightClickAction(11, { selection: true }), 'menu', 'seçimde: düzenleme menüsü');
  assert.equal(rightClickAction(11, { tool: true, options: true }), 'menu', 'seçenekli istem: komut menüsü');
  assert.equal(rightClickAction(11, { tool: true }), 'enter', 'seçeneksiz istem: Enter');
  assert.equal(menuMode({}), 'default');
  assert.equal(menuMode({ selection: true }), 'edit');
  assert.equal(menuMode({ tool: true, selection: true }), 'command');
});

// ---------------------------------------------------------------- varsayılan kip
test('varsayılan menü: Tekrarla <son>, Son girdiler, Pano/Yalıt, Geri al/Yinele, Kaydır/Yakınlaştır, Bul, Seçenekler', () => {
  const has = (c) => ['PAN', 'ZOOM', 'QSELECT', 'OPTIONS', 'U', 'REDO', 'L', 'CIRCLE'].includes(c.toUpperCase());
  const m = buildCanvasMenu('default', { last: 'line', history: ['L', '10,5', 'CIRCLE', 'l'], has, canUndo: true, undoLabel: 'Çizgi', canRedo: false });
  assert.deepEqual(ids(m), ['repeat', 'recent', '-', 'clipboard', 'isolate', '-', 'undo', 'redo', 'pan', 'zoom', '-', 'qselect', 'quickcalc', 'find', 'options']);
  assert.match(m[0].label, /LINE/);
  assert.deepEqual(m[0].act, { type: 'run', cmd: 'line' });
  assert.ok(m[0].bold, 'Tekrarla kalın (sağ tıkın varsayılanı)');
  assert.deepEqual(byId(m, 'recent').items.map((x) => x.label), ['L', 'CIRCLE'], 'boşta yalnız komutlar; aynı komut bir kez');
  assert.deepEqual(byId(m, 'recent:0').act, { type: 'input', text: 'L' }, 'komut satırına yazılmış gibi');
  assert.equal(byId(m, 'undo').disabled, false);
  assert.match(byId(m, 'undo').label, /Çizgi/);
  assert.equal(byId(m, 'redo').disabled, true);
  assert.equal(byId(m, 'copyclip').disabled, true, 'seçim yok: Kopyala gri');
  assert.equal(byId(m, 'pasteclip').disabled, true, 'komut kayıtlı değilse gri');
  assert.equal(byId(m, 'quickcalc').disabled, true);
  assert.equal(byId(m, 'options').disabled, false);
  assert.deepEqual(byId(m, 'find').act, { type: 'ui', name: 'find' });
  // son komut yoksa Tekrarla yok; boş geçmiş: Son girdiler yok; baştaki ayraç atılır
  const m2 = buildCanvasMenu('default', { has });
  assert.equal(m2[0].id, 'clipboard');
  // komut gelince öğe kendiliğinden etkinleşir
  const m3 = buildCanvasMenu('default', { has: () => true, selCount: 0 });
  assert.equal(byId(m3, 'pasteclip').disabled, false);
  assert.equal(byId(m3, 'cutclip').disabled, true, 'Kes seçim ister');
  assert.equal(byId(m3, 'unisolateobjects').disabled, false);
  assert.equal(byId(m3, 'isolateobjects').disabled, true, 'Yalıt seçim ister');
});

// ---------------------------------------------------------------- düzenleme kipi
test('düzenleme menüsü: seçime bağlı öğeler (Sil, Taşı, Seçimi kopyala, Ölçekle, Döndür, Çizim sırası, Grup, Özellikler)', () => {
  const has = (c) => ['GROUP', 'UNGROUP', 'QSELECT', 'QPROPS', 'COPYCLIP'].includes(c);
  const m = buildCanvasMenu('edit', { last: 'move', has, selCount: 2 });
  for (const id of ['repeat', 'erase', 'move', 'copy', 'scale', 'rotate', 'draworder', 'group', 'deselect', 'properties', 'qprops', 'find']) assert.ok(byId(m, id), id);
  assert.deepEqual(byId(m, 'erase').act, { type: 'run', cmd: 'ERASE' });
  assert.deepEqual(byId(m, 'draworder:front').act, { type: 'ui', name: 'draworder:front' });
  assert.equal(byId(m, 'copyclip').disabled, false, 'seçim var + komut var');
  assert.equal(byId(m, 'addselected').disabled, true, 'Seçileni ekle tek nesne ister');
  assert.equal(buildCanvasMenu('edit', { has: () => true, selCount: 1 }).some((x) => x.id === 'addselected' && !x.disabled), true);
  assert.ok(!byId(m, 'undo'), 'düzenleme menüsünde Geri al yok (AutoCAD)');
  assert.ok(!byId(m, 'options'));
});

// ---------------------------------------------------------------- komut kipi
test('komut menüsü: Enter, İptal, Son girdiler (değerler), istem seçenekleri, nokta isteminde yakalama geçersiz kılmaları', () => {
  const options = [{ label: 'Kapat', short: 'K', submit: '_Close', isDefault: false }, { label: 'Geri al', short: 'G', submit: '_Undo', isDefault: true }];
  const m = buildCanvasMenu('command', { options, pointPrompt: true, history: ['L', '10,5', '@5<45', 'CIRCLE', '2,5'] });
  assert.deepEqual(ids(m), ['enter', 'cancel', 'recent', '-', 'opt:0', 'opt:1', '-', 'snapov']);
  assert.deepEqual(m[0].act, { type: 'enter' });
  assert.deepEqual(byId(m, 'cancel').act, { type: 'cancel' });
  assert.deepEqual(byId(m, 'recent').items.map((x) => x.label), ['10,5', '@5<45', '2,5'], 'komut içinde değerler ve noktalar');
  assert.deepEqual(byId(m, 'opt:0').act, { type: 'keyword', submit: '_Close' });
  assert.equal(byId(m, 'opt:1').bold, true, 'varsayılan seçenek kalın');
  assert.equal(byId(m, 'opt:0').kbd, 'K');
  const snaps = byId(m, 'snapov').items.filter((x) => x !== '-');
  assert.deepEqual(byId(m, 'snap:END').act, { type: 'input', text: 'END' });
  for (const s of snaps) assert.ok(parseOverride(s.kbd), `${s.kbd} komut satırında yakalama geçersiz kılmasıdır`);
  assert.equal(snaps.length, SNAP_OVERRIDES.filter((x) => x !== '-').length);
  // seçeneksiz, nokta olmayan istem
  assert.deepEqual(ids(buildCanvasMenu('command', {})), ['enter', 'cancel']);
  // eski istem metninden ayrıştırılan önek seçeneği komut satırına yazılır (değer ardından)
  const legacy = buildCanvasMenu('command', { options: [{ label: 'iç çap', key: 'İ', kind: 'prefix' }, { label: 'Evet', key: 'E', kind: 'value' }] });
  assert.deepEqual(byId(legacy, 'opt:0').act, { type: 'fill', text: 'İ' });
  assert.deepEqual(byId(legacy, 'opt:1').act, { type: 'input', text: 'E' });
});

test('yardımcılar: tidy ayraçları ve boş alt menüleri ayıklar; recentInputs; commandLabel', () => {
  assert.deepEqual(tidy(['-', { id: 'a' }, '-', '-', { id: 's', items: [] }, { id: 'b' }, '-']), [{ id: 'a' }, '-', { id: 'b' }]);
  assert.deepEqual(recentInputs('default', ['LINE', ' line ', '', null, '(+ 1 2)', '#0,0', 'ZOOM']), ['LINE', 'ZOOM']);
  assert.deepEqual(recentInputs('command', ['LINE', '<45', '#0,0', '-5', '.5', '(getpoint)']), ['<45', '#0,0', '-5', '.5', '(getpoint)']);
  assert.equal(recentInputs('default', Array.from({ length: 30 }, (_, i) => 'C' + i)).length, 10);
  assert.equal(commandLabel('pline'), 'PLINE');
  assert.equal(commandLabel('C:MYCMD'), 'MYCMD');
});

// ---------------------------------------------------------------- inceleme düzeltmeleri
test('Son girdiler (boşta/seçimde) yalnız komutlar: istem yanıtları, yazı içeriği, katman adları listelenmez', () => {
  const known = new Set(['LINE', 'L', 'ZOOM', 'MOVE']);
  const has = (c) => known.has(String(c).toUpperCase());
  const hist = ['K', 'NYY 3x2.5', 'Kapat', 'LINE', 'Aydınlatma', 'U', 'zoom', '10,5', 'MOVE'];
  assert.deepEqual(recentInputs('default', hist, 10, has), ['LINE', 'zoom', 'MOVE']);
  assert.deepEqual(recentInputs('default', hist).length, 8, 'süzgeç verilmezse eski davranış');
  for (const mode of ['default', 'edit']) {
    const m = buildCanvasMenu(mode, { last: 'line', history: hist, has, selCount: 1 });
    assert.deepEqual(byId(m, 'recent').items.map((x) => x.label), ['LINE', 'zoom', 'MOVE'], mode);
  }
  // komut içinde değerler süzülmez (komut adı denetimi yok)
  const c = buildCanvasMenu('command', { history: ['10,5', 'LINE', '@3<45'], has: () => false });
  assert.deepEqual(byId(c, 'recent').items.map((x) => x.label), ['10,5', '@3<45']);
});

test('Tekrarla etiketi iç eylem adı değil komut adı gösterir (AutoCAD "Repeat LINE")', () => {
  const builtin = { L: 'line', LINE: 'line', CIZGI: 'line', RC: 'cloud', REVCLOUD: 'cloud', BULUT: 'cloud', ZE: 'zoomext', U: 'undo', UNDO: 'undo' };
  const ext = { SNAP: 'snapcmd', SN: 'snapcmd', ADIMYAKALAMA: 'snapcmd', AJAN: 'agentChat', AI: 'agentChat', ASISTAN: 'agentChat', YARDIMARA: 'helpsearch', HELPSEARCH: 'helpsearch' };
  const tb = [builtin, ext];
  assert.equal(commandDisplayName('line', tb), 'LINE');
  assert.equal(commandDisplayName('snapcmd', tb), 'SNAP', 'SNAPCMD değil');
  assert.equal(commandDisplayName('agentChat', tb), 'AJAN', 'AGENTCHAT değil');
  assert.equal(commandDisplayName('cloud', tb), 'REVCLOUD', 'iki harfli kısaltma yerine tam ad');
  assert.equal(commandDisplayName('zoomext', tb), 'ZE', 'tek takma ad');
  assert.equal(commandDisplayName('helpsearch', tb), 'HELPSEARCH', 'kayıtlı komut adı');
  assert.equal(commandDisplayName('U', tb), 'U');
  assert.equal(commandDisplayName('C:MYCMD', tb), 'MYCMD', 'LISP komutu');
  const m = buildCanvasMenu('default', { last: 'snapcmd', cmdName: (id) => commandDisplayName(id, tb), has: () => true });
  assert.match(m[0].label, /SNAP\b/);
  assert.doesNotMatch(m[0].label, /SNAPCMD/);
  assert.deepEqual(m[0].act, { type: 'run', cmd: 'snapcmd' }, 'eylem değişmez');
});

test('menü bağlamı: gerçek kayıtlarla Tekrarla adı ve Son girdiler süzgeci', () => {
  const { ed } = mkEditor();
  const store = memStore();
  registerCommand(['ORNEKKOMUT', 'OK2', 'ORNEKUZUNAD'], 'ornekKomutEylem');
  registerAction('ornekKomutEylem', () => {});
  store.setItem('voltcad.history', JSON.stringify(['K', 'NYY 3x2.5', 'ORNEKKOMUT', 'L']));
  const old = globalThis.localStorage;
  globalThis.localStorage = store;
  try {
    setHost({ editor: ed, app: ed.app });
    ed.lastCommand = 'ornekKomutEylem';
    const ctx = menuContext({ editor: ed });
    assert.equal(ctx.cmdName('ornekKomutEylem'), 'ORNEKKOMUT', 'eklenti kaydı: ilk uzun takma ad');
    assert.equal(ctx.cmdName('line'), 'LINE', 'yerleşik tablo');
    const m = buildCanvasMenu('default', ctx);
    assert.match(m[0].label, /ORNEKKOMUT$/);
    assert.deepEqual(byId(m, 'recent').items.map((x) => x.label), ['ORNEKKOMUT', 'L']);
  } finally { globalThis.localStorage = old; }
});

// ---------------------------------------------------------------- sağ tık özelleştirme
test('Sağ tık özelleştirme: SHORTCUTMENU bitleri ↔ pencere (AutoCAD Right-Click Customization)', () => {
  assert.deepEqual(rmbFromBits(11), { enabled: true, timed: false, defaultMenu: true, editMenu: true, command: 'options' });
  assert.deepEqual(rmbFromBits(0), { enabled: false, timed: false, defaultMenu: false, editMenu: false, command: 'enter' });
  assert.equal(rmbFromBits(12).command, 'always', '4 ve 8 birlikte: her zaman');
  assert.equal(rmbFromBits(16).timed, true);
  for (let b = 0; b < 32; b++) {
    const o = rmbFromBits(b);
    const back = bitsFromRmb(o);
    assert.equal(back, b & 4 ? b & ~8 : b, `bit ${b}`);
  }
  assert.equal(bitsFromRmb({ enabled: false, defaultMenu: true }), 0, 'kısayol menüleri kapalı → her yerde Enter');
  assert.equal(bitsFromRmb({ enabled: true, timed: true, defaultMenu: true, editMenu: true, command: 'options' }), 27);
  assert.equal(bitsFromRmb({ enabled: true, command: 'always' }), SCM.COMMAND);
});

// ---------------------------------------------------------------- Editor ile
test('Editor sağ tık: varsayılan (11) boşta menü, seçenekli istemde komut menüsü; menü bağlamı istemin seçeneklerini taşır', () => {
  const { ed, app, doc } = mkEditor();
  SYSVARS.set('SHORTCUTMENU', 11);
  try {
    const calls = [];
    app.canvasMenu = (e, st) => { calls.push(st); return true; };
    let enters = 0;
    const realEnter = ed.enter.bind(ed);
    ed.enter = () => { enters++; realEnter(); };
    ed.rightClick({ pointerId: 1, clientX: 5, clientY: 5 }, null);
    assert.equal(calls.length, 1, 'boşta: menü');
    assert.equal(enters, 0);
    ed.run('L');
    assert.equal(ed.tool.prompt.includes('['), false, 'ilk nokta istemi seçeneksiz (sağ tık = Enter)');
    ed.input('0,0');
    ed.rightClick({ pointerId: 1 }, null);
    assert.equal(calls.length, 2, '[Geri al] seçenekli istem: menü');
    assert.equal(calls[1].tool, true);
    const ctx = menuContext({ editor: ed });
    assert.ok(ctx.options.some((o) => o.submit === '_Undo'), 'yapılandırılmış istemin seçeneği');
    assert.equal(ctx.pointPrompt, true);
    const m = buildCanvasMenu(menuMode(calls[1]), ctx);
    assert.equal(m[0].id, 'enter');
    // menüden seçenek: komut satırına yazılmış gibi
    ed.input('10,0');
    assert.equal([...doc.items.values()].length, 1);
    runAct(byId(m, 'opt:0').act, { editor: ed, app });
    assert.equal([...doc.items.values()].length, 0, 'Geri al son parçayı sildi');
    runAct({ type: 'cancel' }, { editor: ed, app });
    assert.equal(ed.tool, null);
    // seçimde düzenleme menüsü; Sil eylemi seçimi siler
    doc.addEntities('ekle', [line(0, 0, 5, 5)]);
    const id = [...doc.items.keys()][0];
    {
      ed.sel.add(id); ed.selectionChanged();
      const c2 = menuContext({ editor: ed });
      assert.equal(c2.selCount, 1);
      runAct({ type: 'ui', name: 'deselect' }, { editor: ed, app });
      assert.equal(ed.sel.size, 0);
    }
    assert.equal(menuContext({ editor: ed }).last, 'line', 'Tekrarla son komutu gösterir');
  } finally { SYSVARS.set('SHORTCUTMENU', SHORTCUTMENU_DEFAULT); }
});

test('süreye bağlı sağ tık: hızlı tık Enter; basılı tutunca menü süre dolunca açılır, bırakınca ayrıca Enter yok', () => {
  const { ed, app } = mkEditor();
  mock.timers.enable({ apis: ['setTimeout'] });
  SYSVARS.set('SHORTCUTMENU', 16 | 11);
  SYSVARS.set('SHORTCUTMENUDURATION', 300);
  try {
    let menus = 0, enters = 0;
    app.canvasMenu = () => { menus++; return true; };
    ed.enter = () => { enters++; };
    // hızlı tık
    ed.rightClick({ pointerId: 1 }, null);
    ed.onUp({ pointerId: 1, button: 2, clientX: 0, clientY: 0 });
    assert.equal(enters, 1); assert.equal(menus, 0);
    mock.timers.tick(1000);
    assert.equal(menus, 0, 'zamanlayıcı iptal edildi');
    // uzun basış
    ed.rightClick({ pointerId: 1 }, null);
    mock.timers.tick(299);
    assert.equal(menus, 0);
    mock.timers.tick(2);
    assert.equal(menus, 1, 'süre dolunca menü (bırakmadan)');
    ed.onUp({ pointerId: 1, button: 2, clientX: 0, clientY: 0 });
    assert.equal(enters, 1, 'bırakınca Enter yok');
  } finally {
    mock.timers.reset();
    SYSVARS.set('SHORTCUTMENU', SHORTCUTMENU_DEFAULT);
    SYSVARS.set('SHORTCUTMENUDURATION', 250);
  }
});

test('OPTIONS komutu kayıtlı (eklenti) ve inceleme modunda izinli', async () => {
  await import('../src/ext/options.js'); // Ü5.5: komut buraya taşındı
  const { REVIEW_ALLOW } = await import('../src/review/mode.js');
  assert.equal(registry.commands.OPTIONS, 'options');
  assert.equal(registry.commands.OP, 'options');
  assert.equal(typeof registry.actions.options, 'function');
  assert.ok(REVIEW_ALLOW.includes('options'));
  void setHost;
});

// ---------------------------------------------------------------- durum çubuğu
test('durum çubuğu: AutoCAD sırası, özelleştirme tercihi kalıcı, OSNAP sağ tık listesi', () => {
  assert.deepEqual(STATUS_ITEMS.map((x) => x.id), ['coords', 'grid', 'snap', 'dyn', 'ortho', 'polar', 'otrack', 'osnap', 'lwt', 'cycle', 'pick', 'ws', 'qp', 'bg']);
  // main.js düğme sırası (grid, snap, osnap, polar, otrack, dyn, ortho, lwt, bg) + eklenti düğmesi
  assert.deepEqual(orderStatus(['grid', 'snap', 'osnap', 'polar', 'otrack', 'dyn', 'ortho', 'lwt', 'bg', 'xyz', 'qp', 'pick', 'coords']),
    ['coords', 'grid', 'snap', 'dyn', 'ortho', 'polar', 'otrack', 'osnap', 'lwt', 'pick', 'qp', 'bg', 'xyz']);
  const st = memStore();
  let p = loadStatusPrefs(st);
  assert.deepEqual(p, { hidden: [] }, 'varsayılan: hepsi görünür');
  assert.equal(isVisible(p, 'lwt'), true);
  p = setVisible(p, 'lwt', false);
  p = setVisible(p, 'coords', false);
  saveStatusPrefs(p, st);
  const q = loadStatusPrefs(st);
  assert.equal(isVisible(q, 'lwt'), false);
  assert.equal(isVisible(q, 'coords'), false);
  assert.equal(isVisible(setVisible(q, 'lwt', true), 'lwt'), true);
  st.setItem(STATUS_PREF_KEY, '{bozuk');
  assert.deepEqual(loadStatusPrefs(st), { hidden: [] }, 'bozuk tercih yok sayılır');
  st.setItem(STATUS_PREF_KEY, JSON.stringify({ hidden: ['grid', 5, null] }));
  assert.deepEqual(loadStatusPrefs(st).hidden, ['grid']);
  // OSNAP: 4133 = END + CEN + INT + EXT
  const m = osnapMenuModel(4133);
  assert.equal(m.length, 14);
  assert.deepEqual(m.filter((x) => x.on).map((x) => x.kind), ['end', 'center', 'int', 'ext']);
  assert.equal(m[0].kind, 'end');
  assert.equal(toggleOsnapBit(4133, 'mid'), 4135);
  assert.equal(toggleOsnapBit(4135, 'mid'), 4133);
  assert.equal(toggleOsnapBit(4133 | 16384, 'end'), 4132, 'kapalı biti (16384) maskeye karışmaz');
});
