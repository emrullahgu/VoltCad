// Ü5.2 — Çalışma alanları: depo mantığı, profil dosyası, komutlar ve sistem değişkenleri (docs/features/workspaces.md)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as W from '../src/workspace/store.js';
import * as M from '../src/ui/dock/model.js';
import { keywordConflicts } from '../src/prompt.js';
import { setLang } from '../src/i18n.js';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const { registry, setHost, getSysvar, setSysvar } = await import('../src/ext-api.js');
const ext = await import('../src/ext/workspace.js');
const { statusPrefs } = await import('../src/ext/statusbar.js');
const { classifyCommand } = await import('../src/review/mode.js');

const layoutA = () => { const L = M.defaultLayout(); M.place(L, ['props'], { type: 'float', rect: { x: 40, y: 50, w: 300, h: 400 } }); L.zones.right.size = 420; return L; };
const layoutB = () => { const L = M.defaultLayout(); M.closePalette(L, 'x-modules'); M.place(L, ['layers'], { type: 'zone', zone: 'left' }); return L; };
const A = () => W.makeData(layoutA(), { hidden: ['lwt'] }), B = () => W.makeData(layoutB(), { hidden: [] });
const roundtrip = (S) => W.normalizeStore(JSON.parse(JSON.stringify(S)));

// ---------------------------------------------------------------- depo
test('boş / bozuk depo: yalnız yerleşik Varsayılan; bozuk ve yinelenen kayıtlar atılır', () => {
  for (const raw of [null, 5, [], { v: 99 }, { v: 1, items: 'x' }]) {
    const S = W.normalizeStore(raw);
    assert.deepEqual(S.items.map((x) => x.id), ['default']); assert.equal(S.current, 'default');
  }
  const S = W.normalizeStore({ v: 1, current: 'yok', items: [
    { id: 'w1', name: 'Elektrik', data: A() }, { id: 'w1', name: 'Kopya', data: A() }, { id: 'w2', name: 'ELEKTRİK', data: A() },
    { id: 'w3', name: 'drafting & annotation', data: A() }, { id: 'w4', name: 'Boş', data: null }, { id: '__proto__', name: 'x', data: A() },
    { id: 'default', name: 'başka', data: null }, { id: 'w5', name: 'Son', data: B() }, null,
  ] });
  assert.deepEqual(S.items.map((x) => [x.id, x.name]), [['w1', 'Elektrik'], ['default', 'Varsayılan'], ['w5', 'Son']], 'sıra korunur, yerleşik ad değişmez');
  assert.equal(S.current, 'default');
  assert.deepEqual(roundtrip(S), S);
});

test('kaydet / geç / otomatik kayıt: düzen ve durum çubuğu birlikte saklanır', () => {
  const S = W.normalizeStore(null);
  const w = W.saveAs(S, '  Elektrik   Proje ', A());
  assert.equal(w.name, 'Elektrik Proje'); assert.equal(S.current, w.id);
  // değişiklik kaydedilmeden geçiş (WSAUTOSAVE=0)
  let d = W.switchTo(S, 'default', () => assert.fail('otomatik kayıt kapalı'));
  assert.deepEqual(d, W.factoryData());
  d = W.switchTo(S, w.id, B);
  assert.equal(d.layout.zones.right.size, 420); assert.equal(d.layout.floats.length, 1); assert.deepEqual(d.status.hidden, ['lwt']);
  d.layout.zones.right.size = 1; assert.equal(w.data.layout.zones.right.size, 420, 'uygulanan kopya kaydı bozmaz');
  // WSAUTOSAVE=1: ayrılınan alan güncellenir, aynı alan yeniden seçilirse kayıtlı hâline döner
  S.autosave = true;
  d = W.switchTo(S, w.id, () => assert.fail('aynı alan kaydedilmez'));
  assert.equal(d.layout.floats.length, 1);
  W.switchTo(S, 'default', B);
  assert.deepEqual(w.data, B());
  // aynı ada kayıt üstüne yazar
  assert.equal(W.saveAs(S, 'ELEKTRİK PROJE', A()).id, w.id); assert.equal(S.items.length, 2);
  assert.throws(() => W.switchTo(S, 'w99', B), { code: 'missing' });
});

test('varsayılana dönüş: değiştirilmiş yerleşik alan fabrika düzenine döner, kullanıcı alanı kalır', () => {
  const S = W.normalizeStore(null);
  assert.equal(W.saveAs(S, 'Drafting & Annotation', A()).id, 'default', 'yerleşik alan her dildeki adıyla bulunur');
  W.saveAs(S, 'Bizim', B());
  assert.deepEqual(W.resetDefault(S, A), W.factoryData());
  assert.equal(S.current, 'default'); assert.equal(W.byId(S, 'default').data, null);
  assert.deepEqual(W.findWs(S, 'bizim').data, B());
  assert.equal(W.resetDefault(S, A, { rtl: true }).layout.zones.left.stacks.length, 1);
});

test('ad kuralları, yeniden adlandırma, silme', () => {
  const S = W.normalizeStore(null, { defaultName: 'Standard' });
  const a = W.saveAs(S, 'A', A()), b = W.saveAs(S, 'B', B());
  for (const [n, code] of [['  ', 'empty'], ['x'.repeat(81), 'long'], ['a/b', 'chars'], ['a', 'exists'], ['standard', 'exists'], ['Varsayılan', 'exists']]) assert.equal(W.nameProblem(S, n), code, n);
  assert.throws(() => W.saveAs(S, 'a|b', A()), { code: 'chars' });
  assert.equal(W.rename(S, a.id, 'a').name, 'a', 'yalnız harf büyüklüğü değişebilir');
  assert.throws(() => W.rename(S, a.id, 'b'), { code: 'exists' });
  assert.throws(() => W.rename(S, 'default', 'x'), { code: 'builtin' });
  assert.throws(() => W.remove(S, b.id), { code: 'current' }); assert.throws(() => W.remove(S, 'default'), { code: 'builtin' });
  W.remove(S, a.id); assert.equal(W.findWs(S, 'A'), null);
  assert.equal(W.findWs(S, '"B"').id, b.id, 'tırnaklı ad');
});

// ---------------------------------------------------------------- profil
test('profil: dışa aktar → boş depoya içe aktar aynı alanları ve o anki düzeni verir', () => {
  const S = W.normalizeStore(null);
  W.saveAs(S, 'Bir', A()); W.saveAs(S, 'İki', B()); S.autosave = true; S.label = true;
  const live = W.makeData(layoutA(), { hidden: ['bg'] });
  const P = W.parseProfile('\uFEFF' + W.exportProfile(S, live));
  assert.equal(P.dropped, 0);
  const T = W.normalizeStore(null), r = W.mergeProfile(T, P, { activate: true });
  assert.deepEqual(T, S); assert.deepEqual(r, { added: 2, replaced: 0, apply: live });
  // aynı dosya yeniden: çakışma yok, bir şey eklenmez
  assert.deepEqual(W.profileConflicts(T, P), []);
  assert.deepEqual(W.mergeProfile(T, P), { added: 0, replaced: 0, apply: null }); assert.equal(T.items.length, 3);
});

test('profil: aynı adlı farklı alan sorulur; yeni adla eklenir ya da değiştirilir; geçerli alan doğru eşlenir', () => {
  const src = W.normalizeStore(null); W.saveAs(src, 'Bir', B());
  const P = W.parseProfile(W.exportProfile(src, B()));
  const mk = () => { const S = W.normalizeStore(null); W.saveAs(S, 'Bir', A()); return S; };
  let S = mk();
  assert.deepEqual(W.profileConflicts(S, P).map((c) => c.own.name), ['Bir']);
  W.mergeProfile(S, P, { activate: true });
  assert.deepEqual(S.items.map((x) => x.name), ['Varsayılan', 'Bir', 'Bir (2)']); assert.equal(W.currentWs(S).name, 'Bir (2)');
  assert.deepEqual(W.findWs(S, 'Bir').data, A(), 'kullanıcının alanı değişmedi');
  S = mk();
  assert.equal(W.mergeProfile(S, P, { replace: true }).replaced, 1); assert.deepEqual(W.findWs(S, 'Bir').data, B());
  // dolu depoda yarım aktarma yapılmaz
  S = mk(); for (let i = 0; S.items.length < W.MAX_ITEMS; i++) W.saveAs(S, 'n' + i, A());
  const before = JSON.stringify(S);
  assert.throws(() => W.mergeProfile(S, P), { code: 'full' }); assert.equal(JSON.stringify(S), before);
});

test('profil: dosyada hem "Bir" hem "Bir (2)" varken hiçbir düzen kaybolmaz', () => {
  const sized = (n) => { const L = M.defaultLayout(); L.zones.right.size = n; return W.makeData(L, { hidden: [] }); };
  const store = (...a) => { const S = W.normalizeStore(null); for (const [n, z] of a) W.saveAs(S, n, sized(z)); return S; };
  const sizes = (S) => Object.fromEntries(S.items.filter((x) => x.data).map((x) => [x.name, x.data.layout.zones.right.size]));
  for (const items of [[['Bir', 401], ['Bir (2)', 402]], [['Bir (2)', 402], ['Bir', 401]]]) {
    const src = store(...items), P = W.parseProfile(W.exportProfile(src, sized(400)));
    let S = store(['Bir', 500]);
    assert.deepEqual(W.mergeProfile(S, P, { activate: true }), { added: 2, replaced: 0, apply: P.live });
    assert.deepEqual(sizes(S), { Bir: 500, 'Bir (2)': 402, 'Bir (3)': 401 });
    assert.equal(W.currentWs(S).data.layout.zones.right.size, items.at(-1)[1], 'geçerli alan doğru eşlenir');
    S = store(['Bir', 500]);
    assert.equal(W.mergeProfile(S, P, { replace: true }).replaced, 1); assert.deepEqual(sizes(S), { Bir: 401, 'Bir (2)': 402 });
  }
});

test('profil: yanlış dosyalar anlaşılır kodla reddedilir, bozuk kayıtlar sayılır', () => {
  assert.throws(() => W.parseProfile('{'), { code: 'json' });
  assert.throws(() => W.parseProfile('{"a":1}'), { code: 'format' });
  assert.throws(() => W.parseProfile(JSON.stringify({ format: W.PROFILE_FORMAT, version: 9, workspaces: [] })), { code: 'version' });
  const P = W.parseProfile(JSON.stringify({ format: W.PROFILE_FORMAT, version: 1, workspaces: [{ id: 'w1', name: 'a<b', data: A() }, 7, { id: 'w2', name: 'ok', data: { layout: { v: 1, zones: { right: { size: 1e9 } } }, status: { hidden: [1, 'a'] } } }] }));
  assert.equal(P.dropped, 2);
  const ok = W.findWs(P.store, 'ok').data;
  assert.equal(ok.layout.zones.right.size, M.LIMITS.maxSize); assert.deepEqual(ok.status.hidden, ['a']); assert.equal(P.live, null);
});

// ---------------------------------------------------------------- komutlar (dock yerine sahte yönetici)
let msgs, live, saved, texts, ed;
const last = () => msgs.at(-1);
const run = (name) => { ed.tool = null; const f = registry.tools[registry.commands[name]]; if (f) ed.tool = f(ed); else registry.actions[registry.commands[name]](ed); };
const type = (...a) => { for (const s of a) { if (s === '') ed.tool.finish(); else assert.ok(ed.tool.onValue(s), s); } };
beforeEach(() => {
  mem.clear(); msgs = []; texts = []; saved = []; live = M.defaultLayout();
  statusPrefs.set({ hidden: [] });
  const manager = { on: true, rtl: false, get layout() { return live; }, apply: (L) => { live = M.normalizeLayout(L); } };
  const app = { message: (m) => { if (m) msgs.push(m); }, showText: (title, text) => texts.push(text), dock: { manager } };
  ed = { app, tool: null, setPrompt() {}, finishTool(m) { ed.tool = null; app.message(m); } };
  setHost({ app, editor: ed, toast() {}, saveBlob: async (...a) => { saved.push(a); return a[0]; } });
});

test('WORKSPACE: farklı kaydet, geçerli yap, yeniden adlandır, sil (istem akışı AutoCAD gibi)', () => {
  live = layoutA(); statusPrefs.set({ hidden: ['lwt'] });
  run('WORKSPACE');
  assert.equal(ed.tool.prompt, 'ÇALIŞMA ALANI — Çalışma alanı seçeneğini girin [Geçerli yap/Farklı kaydet/Yeniden adlandır/Sil/Ayarlar/?] <Geçerli yap>:');
  type('F'); assert.ok(ed.tool.spaces, 'ad boşluk içerebilir');
  type('Elektrik Projesi'); assert.equal(ed.tool, null); assert.equal(getSysvar('WSCURRENT'), 'Elektrik Projesi');
  live = M.defaultLayout(); statusPrefs.set({ hidden: [] });
  run('WORKSPACE'); type('', ''); // Enter: Geçerli yap, Enter: geçerli alan → kayıtlı hâline döner
  assert.equal(ed.tool, null); assert.equal(live.zones.right.size, 420); assert.deepEqual(statusPrefs.get().hidden, ['lwt']);
  // var olan ad: <Hayır> yeniden sorar, Evet değiştirir
  live = layoutB();
  run('-WSSAVE'); type(''); assert.match(ed.tool.prompt, /zaten var.*\[Evet\/Hayır\] <Hayır>:$/);
  type(''); assert.match(ed.tool.prompt, /farklı kaydet/); type('elektrik projesi', '_Y'); assert.equal(ed.tool, null);
  run('WORKSPACE'); type('_setCurrent', 'Drafting & Annotation'); assert.equal(getSysvar('WSCURRENT'), 'Varsayılan');
  assert.equal(live.zones.left.stacks.length, 0); assert.deepEqual(statusPrefs.get().hidden, []);
  run('WORKSPACE'); type('_R', 'elektrik projesi', 'Pano'); assert.equal(ed.tool, null);
  run('WORKSPACE'); type('S', 'yok'); assert.match(last(), /bulunamadı: yok/); type('?'); assert.equal(texts.at(-1), '* Varsayılan\n  Pano');
  type('Pano'); assert.equal(ed.tool, null);
  run('WORKSPACE'); type('?'); assert.equal(texts.at(-1), '* Varsayılan'); assert.ok(ed.tool, 'liste sonrası istem sürer');
  assert.deepEqual(keywordConflicts(ext.WS_KEYWORDS), []);
});

test('WSCURRENT / WSAUTOSAVE değişkenleri; WSRESET tek adımda varsayılana döner', () => {
  live = layoutA(); run('-WSSAVE'); type('Bir');
  setSysvar('WSCURRENT', 'varsayılan'); assert.equal(live.floats.length, 0);
  assert.throws(() => setSysvar('WSCURRENT', 'olmayan'), /bulunamadı/); assert.throws(() => setSysvar('WSAUTOSAVE', 2));
  run('WSCURRENT'); assert.match(ed.tool.prompt, /WSCURRENT.*<"Varsayılan">:$/); type('Bir'); assert.equal(live.floats.length, 1);
  setSysvar('WSAUTOSAVE', 1); live = layoutB();
  run('WSRESET'); assert.equal(getSysvar('WSCURRENT'), 'Varsayılan'); assert.equal(live.zones.left.stacks.length, 0);
  setSysvar('WSCURRENT', 'Bir'); assert.equal(live.zones.left.stacks.length, 1, 'WSAUTOSAVE=1: ayrılırken kaydedildi');
  assert.equal(W.normalizeStore(JSON.parse(mem.get(W.WS_KEY))).items.length, 2, 'kalıcı');
});

test('dişli menüsü: alanlar, geçerli işareti, gizlenen alan; başka sekmenin kaydettiği alan görünür ve ezilmez', () => {
  run('-WSSAVE'); type('Bir');
  const S = JSON.parse(mem.get(W.WS_KEY)); S.items.push({ id: 'w7', name: 'Öteki sekme', hidden: false, data: A() }, { id: 'w8', name: 'Gizli', hidden: true, data: A() });
  mem.set(W.WS_KEY, JSON.stringify(S));
  const m = ext.gearMenu(), ws = m.filter((x) => x.id?.startsWith('ws:'));
  assert.deepEqual(ws.map((x) => [x.label, x.checked]), [['Varsayılan', false], ['Bir', true], ['Öteki sekme', false]]);
  ws[2].run(); assert.equal(getSysvar('WSCURRENT'), 'Öteki sekme'); assert.equal(live.floats.length, 1);
  m.find((x) => x.id === 'ws-reset').run(); assert.equal(getSysvar('WSCURRENT'), 'Varsayılan');
  assert.equal(JSON.parse(mem.get(W.WS_KEY)).items.length, 4);
});

test('WSEXPORT profili kaydeder ve geri okunur; komutlar inceleme modunda izinli', async () => {
  live = layoutA(); run('-WSSAVE'); type('Bir');
  await ext.exportFile();
  assert.equal(saved[0][0], 'voltcad-profil.json');
  assert.ok(W.findWs(W.parseProfile(saved[0][1]).store, 'Bir'));
  for (const c of ['WORKSPACE', 'WSSAVE', '-WSSAVE', 'WSSETTINGS', 'WSRESET', 'WSEXPORT', 'WSIMPORT', 'WSCURRENT', 'CALISMAALANI']) assert.equal(classifyCommand(registry.commands[c]), 'allow', c);
});

test('depoya yazılamazsa (kota dolu) değişkenler oturum kopyasını verir; yazılınca yine depodan okunur', () => {
  run('-WSSAVE'); type('Test'); assert.equal(getSysvar('WSCURRENT'), 'Test');
  const { setItem } = localStorage;
  localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  try {
    setSysvar('WSCURRENT', 'Drafting & Annotation'); assert.match(msgs.join('\n'), /kaydedilemedi/);
    assert.equal(getSysvar('WSCURRENT'), 'Varsayılan');
    setSysvar('WSAUTOSAVE', 1); assert.equal(getSysvar('WSAUTOSAVE'), 1);
  } finally { localStorage.setItem = setItem; }
  setSysvar('WSAUTOSAVE', 0); assert.equal(getSysvar('WSAUTOSAVE'), 0); assert.equal(getSysvar('WSCURRENT'), 'Varsayılan');
  assert.equal(JSON.parse(mem.get(W.WS_KEY)).current, 'default');
});

test('yerleşik alanın adı: Türkçede Varsayılan, kataloğu olmayan dilde de Drafting & Annotation', () => {
  try {
    for (const l of ['en', 'de', 'ar']) { setLang(l); assert.equal(ext.gearMenu()[0].label, 'Drafting & Annotation', l); mem.clear(); assert.equal(getSysvar('WSCURRENT'), 'Drafting & Annotation', l); }
  } finally { setLang('tr'); }
  assert.equal(ext.gearMenu()[0].label, 'Varsayılan');
});
