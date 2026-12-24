// Ü5.5 — Seçenekler (OPTIONS) ve CUI: saf modeller ve değişkenler
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const { SYSVARS } = await import('../src/sysvars.js');
const V = await import('../src/options/sysvars.js');
const O = await import('../src/options/schema.js');
const C = await import('../src/options/cui.js');
const K = await import('../src/options/cursor.js');
const { COMMANDS } = await import('../src/editor.js');
const { registry } = await import('../src/ext-api.js');
await import('../src/ext/options.js'); await import('../src/ext/cui.js'); await import('../src/ext/osnap.js'); await import('../src/ext/gripsqp.js');
const { REVIEW_ALLOW } = await import('../src/review/mode.js');

beforeEach(() => { for (const n of Object.keys(V.OPTION_SYSVARS)) SYSVARS.set(n, SYSVARS.entry(n).default); });

// ---------------------------------------------------------------- değişkenler
test('renk değişkenleri: #RGB, #RRGGBB, R,G,B ve otomatik kabul edilir; başka metin reddedilir', () => {
  assert.equal(V.parseColor('#0F8'), '#00ff88'); assert.equal(V.parseColor('12, 0;255'), '#0c00ff');
  assert.equal(V.parseColor('otomatik'), ''); assert.equal(V.parseColor(null), '');
  for (const bad of ['red', '#12345', '256,0,0', 'url(x)', '#fff;}']) assert.equal(V.parseColor(bad), null, bad);
  assert.throws(() => SYSVARS.set('VCMODELBG', 'javascript:1'), /VCMODELBG/);
  assert.equal(V.isDarkColor('#1b1f24'), true); assert.equal(V.isDarkColor('#ffffff'), false);
});

test('aralıklar AutoCAD ile aynı: CURSORSIZE 1–100, PICKBOX 0–50, ZOOMFACTOR 3–100', () => {
  for (const [n, lo, hi] of [['CURSORSIZE', 1, 100], ['PICKBOX', 0, 50], ['ZOOMFACTOR', 3, 100]]) {
    SYSVARS.set(n, lo); SYSVARS.set(n, hi);
    assert.throws(() => SYSVARS.set(n, lo - 1)); assert.throws(() => SYSVARS.set(n, hi + 1)); assert.throws(() => SYSVARS.set(n, 'x'));
  }
});

test('varsayılan ayarlar Ü5.5 öncesi davranışı korur: isabet payı 6 px, tekerlek çarpanı aynı', () => {
  assert.equal(V.pickPx(), 6); assert.equal(V.wheelFactor(1.25), 1.25);
  SYSVARS.set('ZOOMWHEEL', 1);
  assert.ok(Math.abs(V.wheelFactor(1.25) - 0.8) < 1e-12, 'yön ters'); assert.equal(V.wheelFactor(1.25, true), 1.25, 'kıstırma etkilenmez');
  SYSVARS.set('ZOOMWHEEL', 0); SYSVARS.set('ZOOMFACTOR', 30); assert.ok(V.wheelFactor(1.25) < 1.25 && V.wheelFactor(1.25) > 1);
});

test('INSUNITSDEF*: yalnız birimsiz tarafta kullanılır', () => {
  assert.equal(V.srcUnits(0), 0); assert.equal(V.srcUnits(4), 4);
  SYSVARS.set('INSUNITSDEFSOURCE', 6); SYSVARS.set('INSUNITSDEFTARGET', 5);
  assert.equal(V.srcUnits(0), 6); assert.equal(V.srcUnits(4), 4); assert.equal(V.dstUnits(0), 5);
});

test('imleç: boşta artı + kutu, seçimde kutu, komutta artı, kaydırırken hiçbiri; ok seçiliyken artı yok', () => {
  const p = (o) => K.cursorParts({ tool: false, pan: false, selecting: false, mouse: true, arrow: false, ...o });
  assert.deepEqual(p({}), { cross: true, box: true });
  assert.deepEqual(p({ selecting: true, tool: true }), { cross: false, box: true });
  assert.deepEqual(p({ tool: true }), { cross: true, box: false });
  assert.deepEqual(p({ pan: true, tool: true }), { cross: false, box: false });
  assert.deepEqual(p({ arrow: true, tool: true }), { cross: false, box: false });
  assert.deepEqual(p({ mouse: false }), { cross: false, box: false }, 'dokunmatikte boşta imleç yok');
  assert.deepEqual(p({ mouse: false, tool: true }), { cross: true, box: false });
  assert.ok(K.crossHalf(100, 800, 600) >= 1000, '100: tam ekran'); assert.equal(K.crossHalf(5, 1000, 600), 50);
});

// ---------------------------------------------------------------- pencere modeli
test('her seçeneğin değişkeni / komutu tanımlı, denetim türü değişkenin sınırlarına uyar', async () => {
  const fs = await import('node:fs');
  for (const f of fs.readdirSync(new URL('../src/ext/', import.meta.url))) if (f.endsWith('.js')) await import('../src/ext/' + f);
  const all = O.OPTION_TABS.flatMap((x) => x.groups.flatMap(([, i]) => i));
  assert.deepEqual(O.OPTION_TABS.map((x) => x.id), ['files', 'display', 'save', 'plot', 'system', 'user', 'drafting', 'selection']);
  for (const o of all) {
    if (o.kind === 'link') { if (!o.call) assert.ok(registry.commands[o.cmd] ?? COMMANDS[o.cmd], o.cmd); continue; }
    const e = SYSVARS.entry(o.sv); assert.ok(e, o.sv);
    if (o.kind === 'info') { assert.ok(e.readOnly, o.sv); continue; }
    if (o.kind === 'range') for (const v of [o.min, o.max]) assert.doesNotThrow(() => SYSVARS.normalize(o.sv, v), `${o.sv} ${v}`);
    if (o.kind === 'select') for (const [v] of O.optionChoices(o)) assert.doesNotThrow(() => SYSVARS.normalize(o.sv, String(v)), `${o.sv} ${v}`);
    if (o.kind === 'select' && e.default !== undefined) assert.ok(O.optionChoices(o).some(([v]) => v === e.default), `${o.sv}: varsayılan listede`);
    if (o.kind === 'check') for (const v of [0, o.on ?? 1]) assert.doesNotThrow(() => SYSVARS.normalize(o.sv, v), `${o.sv} ${v}`);
    if (o.kind === 'bit') assert.doesNotThrow(() => SYSVARS.normalize(o.sv, o.mask), o.sv);
  }
});

test('bu derlemede olmayan değişken / komut düşer; boş sekme gösterilmez', () => {
  const tabs = O.availableTabs({ hasCommand: () => false, hasCall: () => false });
  assert.ok(!tabs.some((x) => x.id === 'plot')); assert.ok(tabs.some((x) => x.id === 'display'));
});

test('arama: etiket, değişken adı, Türkçe harf ve sözcük sırası', () => {
  const f = (q) => O.searchOptions(O.OPTION_TABS, q).map((x) => x.o.sv);
  assert.ok(f('pickbox').includes('PICKBOX')); assert.ok(f('kutusu SECIM').includes('PICKBOX')); assert.ok(f('IZGARA').includes('GRIDMODE'));
  assert.deepEqual(f('   '), []); assert.deepEqual(f('zzyyxx'), []);
});

test('taslak: Uygula’ya kadar değişmez, eski değere dönünce temizlenir, hatada hepsi geri alınır', () => {
  const d = new O.OptionDraft();
  d.set('PICKBOX', '9'); assert.equal(d.get('PICKBOX'), 9); assert.equal(SYSVARS.get('PICKBOX'), 3); assert.equal(d.dirty, true);
  d.set('PICKBOX', 3); assert.equal(d.dirty, false);
  assert.throws(() => d.set('PICKBOX', 99)); assert.equal(d.dirty, false);
  d.set('PICKBOX', 7); d.set('CURSORSIZE', 40); assert.deepEqual(d.apply().sort(), ['CURSORSIZE', 'PICKBOX']);
  assert.equal(SYSVARS.get('PICKBOX'), 7); assert.equal(d.dirty, false);
  d.reset(['PICKBOX']); assert.equal(d.get('PICKBOX'), 3); assert.equal(SYSVARS.get('PICKBOX'), 7); d.apply();
  SYSVARS.define('TESTBOZUK', { type: 'int', init: 0, set() { throw new Error('olmaz'); }, get: () => 0 });
  d.set('PICKBOX', 8); d.set('TESTBOZUK', 1); assert.throws(() => d.apply(), /olmaz/);
  assert.equal(SYSVARS.get('PICKBOX'), 3, 'önceki değişiklik geri alındı'); assert.equal(d.dirty, true);
  delete SYSVARS.entries.TESTBOZUK;
});

test('profil: çizim değişkenleri ve kayıt güvenliği girmez; güvenilmeyen dosya süzülür', () => {
  const vars = O.profileVars();
  assert.ok(vars.includes('CURSORSIZE')); for (const n of ['INSUNITS', 'SAVETIME', 'ISAVEBAK', 'SECURELOAD']) assert.ok(!vars.includes(n), n);
  const text = JSON.stringify({ format: O.OPT_FORMAT, version: 1, name: '  <b>Ofis</b> ', values: { CURSORSIZE: 30, PICKBOX: 999, SAVETIME: 0, SECURELOAD: 0, __proto__x: 1, VCMODELBG: { a: 1 } } });
  const p = O.parseProfileText(text);
  assert.deepEqual(p.values, { CURSORSIZE: 30 }); assert.equal(p.skipped, 5); assert.ok(!/[<>]/.test(p.name));
  assert.throws(() => O.parseProfileText('{')); assert.throws(() => O.parseProfileText('{"format":"x"}')); assert.throws(() => O.parseProfileText('x'.repeat(O.OPT_MAX_BYTES + 1)));
  const S = O.normalizeProfiles({ items: 'bozuk' }); assert.equal(S.items.length, 1);
  O.addProfile(S, 'Şantiye', { CURSORSIZE: 9 }); assert.throws(() => O.addProfile(S, 'ŞANTİYE', {})); assert.throws(() => O.removeProfile(S, S.current)); assert.throws(() => O.addProfile(S, ' ', {}));
  O.renameProfile(S, 'Şantiye', 'Saha'); assert.ok(O.findProfile(S, 'saha')); O.removeProfile(S, 'Saha'); assert.equal(S.items.length, 1);
  const back = O.parseProfileText(O.exportProfileText({ name: 'A', values: { CURSORSIZE: 12, KOTU: 1 } })); assert.deepEqual(back.values, { CURSORSIZE: 12 });
});

// ---------------------------------------------------------------- CUI
const opts = { known: (w) => !!(COMMANDS[String(w).toUpperCase()] || registry.commands[String(w).toUpperCase()]), idOf: (w) => (w === 'xx' ? 'pluginload' : COMMANDS[String(w).toUpperCase()] || registry.commands[String(w).toUpperCase()] || '') };

test('kısayol çakışması: yerleşik değiştirilebilir, sistem tuşu ve Esc/Enter değiştirilemez, çift atama bildirilir', () => {
  assert.equal(C.checkCombo('Ctrl+F', []).ok, true); assert.ok(C.checkCombo('Ctrl+F', []).builtin);
  for (const k of ['Esc', 'Enter', 'Space', 'Ctrl+C', 'Ctrl+W', 'Ctrl+F5', 'L']) assert.equal(C.checkCombo(k, []).ok, false, k);
  const user = [{ combo: 'Alt+Q', macro: 'LINE' }];
  assert.equal(C.checkCombo('alt+q', user).conflict, 'user'); assert.equal(C.checkCombo('Alt+Q', user, [], 'Alt+Q').ok, true, 'kendisi çakışma değil');
  assert.equal(C.checkCombo('F8', [], [{ combo: 'F8', macro: 'ERASE' }]).conflict, 'key');
});

test('bozuk kayıt: bilinmeyen alan, fazla uzun ve geçersiz tuş atılır', () => {
  const S = C.sanitizeCui({ keys: [{ combo: 'F8', macro: 'LINE' }, { combo: 'F8', macro: 'ARC' }, { combo: 'Ctrl+W', macro: 'X' }, 5], dbl: { LINE: { act: 'macro', macro: '' }, CIRCLE: { act: 'none' }, YOK: { act: 'none' } }, mouse: { b4: { act: 'macro', macro: 'U' }, b9: { act: 'none' } }, menu: { edit: { hide: ['erase', '<x>'], add: [{ macro: 'LINE' }] } }, toolbar: { hide: 'x', order: ['line', 'line'] } });
  assert.deepEqual(S.keys, [{ combo: 'F8', macro: 'LINE' }]); assert.deepEqual(S.dbl, { CIRCLE: { act: 'none' } }); assert.deepEqual(Object.keys(S.mouse), ['b4']);
  assert.deepEqual(S.menu.edit, { hide: ['erase'], add: [{ label: 'LINE', macro: 'LINE' }] }); assert.deepEqual(S.toolbar.order, ['line']);
  for (const x of [null, 5, [], 'a']) assert.deepEqual(C.sanitizeCui(x), C.emptyCui());
});

test('içe aktarma güvenliği: LISP, kod yükleme, güvenlik ayarı ve bilinmeyen komut reddedilir; çok adımlı makro onay ister', () => {
  const ok = (m) => C.checkMacro(m, opts);
  assert.deepEqual(ok('LINE'), { ok: true, multi: false }); assert.equal(ok('^C^C_LINE').ok, true); assert.equal(ok('PL').ok, true);
  assert.equal(ok('ZOOM E\nREGEN').multi, true); assert.equal(ok('^C^CZOOM;E').multi, true);
  for (const m of ['*^C^C(load "x")', '*^C^CPLUGINLOAD', '^C^C$M=$(getvar,clayer)', '$M=LINE']) assert.equal(C.checkMacro(m, opts).ok, false, m);
  for (const m of ['(startapp "calc")', '^C^C(load "x")', 'PLUGINLOAD', 'EKLENTIYUKLE', '_.PLUGINLOAD', 'xx', 'SECURELOAD', '^C^CSETVAR;SECURELOAD;0', 'SETVAR\nTRUSTEDPATHS', 'KURALYUKLE', 'CUIIMPORT', 'AJAN', 'BULUTPAYLAS', 'MAKROOYNAT', 'TANIMSIZKOMUT', 'c:foo', 'LINE $(getvar,x)', '', '^C^C', '*^C^CLINE']) assert.equal(ok(m).ok, false, m);
});

test('içe / dışa aktarma: gidiş-dönüş, birleştirme ve yerine koyma; onaysız makro alınmaz', () => {
  const st = C.sanitizeCui({ keys: [{ combo: 'F8', macro: 'ARC' }, { combo: 'F7', macro: '' }], dbl: { '*': { act: 'props' }, LINE: { act: 'macro', macro: 'ZOOM E\nREGEN' } }, mouse: { b4: { act: 'macro', macro: 'U' } }, menu: { edit: { hide: ['erase'], add: [{ label: 'Kötü', macro: '(foo)' }] } }, toolbar: { hide: ['line'], order: [], add: [{ label: 'D', macro: 'CIRCLE' }] } });
  const sc = [{ combo: 'Alt+Q', label: 'Çiz', macro: 'LINE' }, { combo: 'Alt+W', label: '', itemId: 'p1' }];
  const text = C.exportCui(st, sc); assert.ok(!text.includes('p1'), 'palet öğesine bağlı kısayol taşınmaz');
  const plan = C.planImport('\ufeff' + text, opts);
  assert.deepEqual(plan.rejected.map((x) => x.macro), ['(foo)']); assert.deepEqual(plan.entries.filter((x) => x.multi).map((x) => x.macro), ['ZOOM E\nREGEN']);
  const r = C.applyImport(plan, C.emptyCui(), [{ combo: 'Alt+Q', label: '', macro: 'ARC' }, { combo: 'Alt+E', label: '', macro: 'COPY' }]);
  assert.equal(r.shortcuts.find((x) => x.combo === 'Alt+Q').macro, 'LINE'); assert.ok(r.shortcuts.some((x) => x.combo === 'Alt+E'));
  assert.equal(r.state.dbl.LINE, undefined); assert.deepEqual(r.state.dbl['*'], { act: 'props' }); assert.deepEqual(r.state.keys.map((k) => k.combo).sort(), ['F7', 'F8']); assert.deepEqual(r.state.toolbar.hide, ['line']);
  const all = C.applyImport(plan, C.sanitizeCui({ mouse: { b5: { act: 'none' } } }), [{ combo: 'Alt+E', macro: 'COPY' }], { replace: true, accept: () => true });
  assert.equal(all.state.dbl.LINE.macro, 'ZOOM E\nREGEN'); assert.equal(all.state.mouse.b5, undefined); assert.ok(!all.shortcuts.some((x) => x.combo === 'Alt+E'));
  for (const bad of ['{', '[]', '{"format":"x"}', JSON.stringify({ format: C.CUI_FORMAT, version: 2 }), 'x'.repeat(C.CUI_MAX_BYTES + 1)]) assert.throws(() => C.planImport(bad, opts));
});

test('sağ tık menüsü: gizleme sonrası ayraç kalmaz, özel öğe sona eklenir', () => {
  const items = [{ id: 'a' }, '-', { id: 'b' }, '-', { id: 'c' }];
  assert.deepEqual(C.customizeMenu(items, { hide: ['b', 'a'], add: [] }), [{ id: 'c' }]); assert.deepEqual(C.customizeMenu(items, { hide: ['c'], add: [] }), [{ id: 'a' }, '-', { id: 'b' }]);
  const m = C.customizeMenu([{ id: 'a' }], { hide: [], add: [{ label: 'X', macro: 'LINE' }] }); assert.equal(m.length, 3); assert.deepEqual(m[2].act, { type: 'macro', macro: 'LINE', label: 'X' });
});

test('araç çubuğu: sıra, gizleme ve güncellemeyle gelen yeni düğme komşusunun yanına girer', () => {
  const tb = { order: ['c', 'a', 'yok'], hide: ['a'], add: [] };
  assert.deepEqual(C.toolbarPlan(['a', 'b', 'c'], tb), [{ id: 'c', hidden: false }, { id: 'a', hidden: true }, { id: 'b', hidden: false }]);
  assert.deepEqual(C.toolbarPlan(['a', 'b'], { order: [], hide: [], add: [] }).map((x) => x.id), ['a', 'b']);
});

test('komutlar kayıtlı ve inceleme modunda sınıflı', () => {
  for (const [c, id] of [['OPTIONS', 'options'], ['OP', 'options'], ['SEÇENEKLER', 'options'], ['CUI', 'cui'], ['CUIEXPORT', 'cuiexport'], ['CUIIMPORT', 'cuiimport'], ['KISAYOL', 'shortcuts']]) { assert.equal(registry.commands[c], id, c); assert.ok(REVIEW_ALLOW.includes(id), id); }
});

test('içe aktarma: komut menüsünde Enter / İptal gizlenemez; REVCLOUD bulut komutu sayılmaz', () => {
  assert.deepEqual(C.sanitizeCui({ menu: { command: { hide: ['enter', 'cancel', 'pan'] } } }).menu.command.hide, ['pan']);
  for (const m of ['REVCLOUD', 'BULUT', 'MLEADEREDIT', 'AIMLEADEREDITADD']) assert.equal(C.checkMacro(m, opts).ok, true, m);
  for (const m of ['BULUTAC', 'CLOUDSAVE', 'SETVAR SECURELOAD 0', 'SETVAR \u017fECURELOAD 0']) assert.equal(C.checkMacro(m, opts).ok, false, m);
});

test('OPTIONS’taki kullanıcı tercihleri kalıcıdır; DWG yerinde kayıt profille değişmez', () => {
  for (const n of ['XREFTYPE', 'VISRETAIN', 'PROXYNOTICE']) assert.equal(SYSVARS.entry(n).scope, 'registry', n);
  for (const n of ['DWGINPLACE', 'DWGCTRLS']) assert.ok(!O.profileVars().includes(n), n);
});

test('koyu temada beyaz zemine çizim (yazdırma, PNG): beyaz çizgi siyah olur', async () => {
  const { Renderer } = await import('../src/renderer.js');
  const r = Object.create(Renderer.prototype); r.themeDark = true; r.colors = {}; r.layout = null; r.doc = { layers: new Map([['0', { color: '#ffffff' }]]) };
  assert.equal(r.colorOf({ layer: '0' }), '#ffffff'); assert.equal(r.colorOf({ layer: '0' }, false), '#000000');
  r.colors = { model: '#ffffff' }; assert.equal(r.darkBg, false); assert.equal(r.colorOf({ layer: '0' }), '#000000'); assert.equal(r.backColor(true), '#1b1f24', 'dışa aktarım kullanıcı zeminini almaz');
});
