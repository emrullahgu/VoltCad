// Salt okunur inceleme modu (src/review/mode.js, src/ext/review.js; docs/features/review-mode.md).
// Kabul (plan §3 inceleme-modu): her komut izinli/yasak diye sınıflanmıştır (sınıflanmamış komut bu testi kırar);
// engellenen commit belgeyi değiştirmez; telefonda dosya açılınca mod kendiliğinden başlar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  REVIEW_ALLOW, REVIEW_DENY, classifyCommand, isAllowedInReview, overlap, resolveForReview, decideRun,
  installCommitGuard, hasCommitGuard, snapshotLayers, restoreLayers, detectDevice, shouldAutoStart, createThrottle,
  layerPanelDecision, REVIEW_DENY_PREFIXES,
} from '../src/review/mode.js';
import { registry, setHost, getSysvar, setSysvar } from '../src/ext-api.js';
import { COMMANDS, resolveCommand } from '../src/editor.js';
import { CadDocument } from '../src/document.js';
import { REVIEW_SAFE_NAMES, createReviewFilter } from '../src/touch/palette.js';

// Bütün eklenti modüllerini yükle (otomatik yükleme ile aynı küme): komut tablosu eksiksiz olsun.
const EXT_DIR = new URL('../src/ext/', import.meta.url);
for (const f of fs.readdirSync(EXT_DIR).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, EXT_DIR));
const review = await import('../src/ext/review.js');
const palette = await import('../src/ext/touchpalette.js');

/** Çalıştırılabilir bütün iç komut adları: çekirdek takma adları, eklenti takma adları, eklenti eylem ve araçları. */
function allCommandNames() {
  const s = new Set([...Object.values(COMMANDS), ...Object.values(registry.commands), ...Object.keys(registry.actions), ...Object.keys(registry.tools)]);
  return [...s].sort();
}

test('her komut izinli ya da yasak diye sınıflanmış (sınıflanmamış komut testi kırar)', async () => {
  // registerInit ile çalışma anında kaydedilen komutlar da sayılsın (ör. actrec.js her sistem değişkeni için sv_<ad>)
  setHost(fakeHost(new CadDocument()).host);
  await new Promise((r) => setTimeout(r, 0));
  const names = allCommandNames();
  assert.ok(names.some((n) => n.startsWith('sv_')) && names.includes('sv_clayer') && names.includes('sv_vcreview'), 'başlatmada kaydedilen sv_* komutları sayılmalı');
  assert.ok(names.length > 400, `komut sayısı beklenenden az: ${names.length}`);
  const missing = names.filter((n) => classifyCommand(n) == null);
  assert.deepEqual(missing, [], `sınıflanmamış komut(lar): ${missing.join(', ')} — src/review/mode.js REVIEW_ALLOW ya da REVIEW_DENY listesine ekleyin`);
});

test('izin ve ret listeleri çakışmıyor, yinelenen yok, izinli adlar gerçekten var', () => {
  assert.deepEqual(overlap(), []);
  assert.equal(new Set(REVIEW_ALLOW).size, REVIEW_ALLOW.length);
  assert.equal(new Set(REVIEW_DENY).size, REVIEW_DENY.length);
  const known = new Set(allCommandNames());
  const stale = REVIEW_ALLOW.filter((n) => !known.has(n));
  assert.deepEqual(stale, [], 'izin listesinde artık olmayan komut');
});

test('düzenleyen temel komutlar yasak, görüntüleme / ölçüm komutları izinli', () => {
  for (const n of ['line', 'erase', 'move', 'copy', 'hatch', 'undo', 'redo', 'plot', 'setvar', 'purge', 'measure', 'ucs', 'gc:HOR', 'gc:TAN', 'symbol:PRIZ', 'agentProviders', 'dwgout', 'layerstate'])
    assert.equal(classifyCommand(n), 'deny', n);
  for (const n of ['zoom', 'zoomext', 'pan', 'view3d', 'dist', 'area', 'areapick', 'idpoint', 'list', 'navvcube', 'measuregeom', 'reviewmode', 'cancel'])
    assert.equal(classifyCommand(n), 'allow', n);
  // komut satırına yazılan değişken adları: aile yasak, yalnız VCREVIEW (moddan çıkış) izinli
  assert.ok(REVIEW_DENY_PREFIXES.includes('sv_'));
  for (const n of ['sv_clayer', 'sv_osmode', 'sv_ltscale', 'sv_insunits', 'sv_vcreviewauto']) assert.equal(classifyCommand(n), 'deny', n);
  assert.equal(classifyCommand('sv_vcreview'), 'allow');
  assert.equal(resolveForReview('VCREVIEW', { resolve: resolveCommand }), 'sv_vcreview');
  // sınıflanmamış (ör. LISP C: komutu, yeni eklenti) varsayılan RET
  assert.equal(classifyCommand('C:BENIMKOMUT'), null);
  assert.equal(isAllowedInReview('C:BENIMKOMUT'), false);
  assert.equal(isAllowedInReview(''), false);
});

test('dokunmatik paletin güvenli listesi inceleme modunda izinli; palet politikası bu birimden geliyor', () => {
  for (const n of REVIEW_SAFE_NAMES) assert.equal(classifyCommand(n), 'allow', n);
  const f = createReviewFilter({ allow: REVIEW_ALLOW });
  assert.equal(f({ id: 'INCELE', name: 'reviewmode', aliases: ['INCELE'], source: 'ext' }), true);
  assert.equal(f({ id: 'L', name: 'line', aliases: ['L'], source: 'core' }), false);
});

test('resolveForReview / decideRun: takma adlar, kullanıcı takma adı, mod kapalıyken her şey serbest', () => {
  const r = (raw, aliases = {}) => resolveForReview(raw, { aliases, resolve: resolveCommand });
  assert.equal(r('L'), 'line');
  assert.equal(r(' di '), 'dist');
  assert.equal(r('INCELE'), 'reviewmode');
  assert.equal(r('İNCELE'), 'reviewmode');
  assert.equal(r('OLC', { OLC: 'LINE' }), 'line'); // kullanıcı takma adı çekirdek takma adından önce gelir
  assert.equal(resolveForReview('ZE', { core: COMMANDS }), 'zoomext');
  assert.deepEqual(decideRun('line', false), { ok: true, name: 'line', cls: 'deny' });
  assert.equal(decideRun('line', true).ok, false);
  assert.equal(decideRun('dist', true).ok, true);
  assert.equal(decideRun('C:X', true).ok, false);
});

// ---------------------------------------------------------------- belge koruması

function sampleDoc() {
  const doc = new CadDocument();
  doc.ensureLayer?.('0');
  doc.addEntities('ilk', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 10, y: 0 } }]);
  doc.dirty = false;
  return doc;
}

function fingerprint(doc) {
  return JSON.stringify({
    items: [...doc.items.entries()].map(([id, it]) => [id, it.e]), order: doc.order,
    undo: doc.undoStack.length, redo: doc.redoStack.length, dirty: doc.dirty,
  });
}

test('engellenen commit belgeyi değiştirmez (yığınlar, dirty, kancalar, change olayı dâhil)', () => {
  const proto = { commit() { return 'c'; }, undo() { return 'u'; }, redo() { return 'r'; } };
  let on = true; const blocked = [];
  const off = installCommitGuard(proto, { isActive: () => on, onBlocked: (i) => blocked.push(i.method) });
  assert.equal(proto.commit('x', []), undefined);
  assert.equal(proto.undo(), null);
  assert.equal(proto.redo(), null);
  assert.equal(proto.commit('x', [], null, { remote: true }), 'c', 'ortak çalışmadan gelen değişiklik uygulanır');
  on = false;
  assert.equal(proto.commit('x', []), 'c');
  assert.equal(proto.undo(), 'u');
  assert.deepEqual(blocked, ['commit', 'undo', 'redo']);
  // ikinci kurulum çift sarmaz; kaldırınca özgün yöntemler döner
  const orig = proto.commit;
  installCommitGuard(proto, { isActive: () => true });
  assert.notEqual(proto.commit, orig);
  off(); // eski kaydın kaldırıcısı yenisini bozmaz
  assert.equal(hasCommitGuard(proto), true);
  assert.throws(() => installCommitGuard(null, { isActive: () => true }));
});

test('engellenen commit önceden uygulanmış yan değişikliği hooks.undo ile geri alır (commit(label, [], {undo, redo}) kalıbı)', () => {
  const proto = { commit() { return 'c'; }, undo() { return 'u'; }, redo() { return 'r'; } };
  let on = true; const info = [];
  installCommitGuard(proto, { isActive: () => on, onBlocked: (i) => info.push(i) });
  // vpChange / commitGroups gibi: önce uygula, sonra yalnız geri alma adımı için commit
  const state = { vp: ['A', 'B'] };
  const before = [...state.vp];
  state.vp.splice(1, 1); // "Pencere sil"
  const after = [...state.vp];
  const fake = { undo: () => { state.vp = [...before]; }, redo: () => { state.vp = [...after]; } };
  assert.equal(proto.commit('Pencere sil', [], fake), undefined);
  assert.deepEqual(state.vp, ['A', 'B'], 'silinen pencere geri gelmeli');
  assert.equal(info.at(-1).reverted, true);
  // kancasız ya da undo'suz commit: çağrılacak bir şey yok
  assert.equal(proto.commit('x', [], { journal: {} }), undefined);
  assert.equal(info.at(-1).reverted, false);
  // hatalı geri alma kancası korumayı bozmaz
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(proto.commit('x', [], { undo: () => { throw new Error('bozuk'); } }), undefined); } finally { console.warn = warn; }
  assert.equal(info.at(-1).reverted, false);
  // mod kapalıyken kanca çağrılmaz
  on = false;
  let called = 0;
  assert.equal(proto.commit('y', [], { undo: () => { called++; } }), 'c');
  assert.equal(called, 0);
});

test('gerçek CadDocument: pafta penceresi kalıbı (mutate + commit(label, [], hooks)) inceleme modunda kalıcı değil', () => {
  const doc = sampleDoc();
  const H = fakeHost(doc);
  setHost(H.host);
  review.setActive(true, { quiet: true });
  try {
    const L = { viewports: [{ id: 1, viewHeight: 100 }, { id: 2, viewHeight: 50 }] };
    const snap = () => L.viewports.map((v) => structuredClone(v));
    const restore = (sn) => { L.viewports = structuredClone(sn); };
    const before = snap();
    L.viewports.splice(0, 1); // vpChange mutate()
    const after = snap();
    doc.commit('Pencere sil', [], { undo: () => restore(before), redo: () => restore(after) });
    assert.deepEqual(L.viewports.map((v) => v.id), [1, 2]);
    assert.equal(doc.undoStack.length, 1, 'yalnız sampleDoc adımı');
  } finally { review.setActive(false, { quiet: true }); }
});

test('inceleme modunda pafta penceresi diyaloğu ve QSAVE (app.save) engellenir; sonradan atanan işlev de sarılır', async () => {
  const doc = sampleDoc();
  const H = fakeHost(doc);
  let vpCalls = 0, saves = 0;
  H.host.app.save = async () => { saves++; return true; };
  setHost(H.host); // viewportDialog henüz yok (main.js setHost'u önce çağırır)
  H.host.app.viewportDialog = async () => { vpCalls++; return true; };
  review.setActive(true, { quiet: true });
  try {
    assert.equal(await H.host.app.viewportDialog({}), null);
    assert.equal(await H.host.app.save(), false);
    assert.equal(vpCalls + saves, 0);
    assert.ok(H.msgs.some((m) => /kaydetme/.test(m)));
  } finally { review.setActive(false, { quiet: true }); }
  assert.equal(await H.host.app.viewportDialog({}), true);
  assert.equal(await H.host.app.save(), true);
  assert.equal(vpCalls, 1);
  assert.equal(saves, 1);
});

test('inceleme modunda katman adı değişikliği kancaları çalışmaz', () => {
  let n = 0;
  registry.layerRename.push(() => { n++; });
  const doc = sampleDoc();
  setHost(fakeHost(doc).host); // init kancaları sarar
  review.setActive(true, { quiet: true });
  try { for (const fn of registry.layerRename) fn(doc, 'A', 'B'); } finally { review.setActive(false, { quiet: true }); }
  assert.equal(n, 0);
  registry.layerRename.at(-1)(doc, 'A', 'B');
  assert.equal(n, 1);
  registry.layerRename.pop();
});

test('katman paneli kararı: yalnız göz, geçerli katman, arama, Tümünü aç, İzole et', () => {
  assert.equal(layerPanelDecision({ role: 'eye', type: 'click' }), true);
  assert.equal(layerPanelDecision({ role: 'name', type: 'click' }), true);
  assert.equal(layerPanelDecision({ role: 'name', type: 'dblclick' }), false, 'çift tık: katman ayarları (ad, renk…)');
  assert.equal(layerPanelDecision({ role: 'search', type: 'input' }), true);
  assert.equal(layerPanelDecision({ role: 'showAll', type: 'click' }), true);
  assert.equal(layerPanelDecision({ role: 'isolate', type: 'click' }), true);
  assert.equal(layerPanelDecision({ role: 'none', type: 'click' }), true);
  for (const type of ['click', 'input', 'change', 'mousedown', 'keydown']) assert.equal(layerPanelDecision({ role: 'other', type }), false, type);
  assert.equal(layerPanelDecision({}), false);
});

test('gerçek CadDocument: inceleme modunda commit / deleteIds / undo / redo belgeyi değiştirmez, uzak değişiklik uygulanır', () => {
  assert.equal(hasCommitGuard(CadDocument.prototype), true, 'src/ext/review.js korumayı kurmalı');
  const doc = sampleDoc();
  const H = fakeHost(doc);
  setHost(H.host);
  review.setActive(false, { quiet: true });
  doc.addEntities('ikinci', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 5 }, endPoint: { x: 10, y: 5 } }]);
  doc.dirty = false;
  const hooks = [];
  const offHook = registry.commitHooks.push(({ kind }) => hooks.push(kind));
  let changes = 0;
  const offChange = doc.on((k) => { if (k === 'change') changes++; });
  review.setActive(true, { quiet: true });
  const before = fingerprint(doc);
  const firstId = doc.order[0];
  doc.addEntities('yeni', [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 3 }]);
  doc.deleteIds('sil', [firstId]);
  doc.commit('değiştir', [{ id: firstId, before: structuredClone(doc.items.get(firstId).e), after: { ...doc.items.get(firstId).e, layer: 'X' } }]);
  assert.equal(doc.undo(), null);
  assert.equal(doc.redo(), null);
  assert.equal(fingerprint(doc), before, 'belge değişmemeli');
  assert.equal(doc.layers.has('X'), false);
  assert.equal(changes, 0, 'change olayı çıkmamalı');
  assert.deepEqual(hooks, [], 'commit kancaları çağrılmamalı');
  // uzak (ortak çalışma) değişiklik inceleme sırasında da uygulanır
  doc.commit('uzak', [{ id: 777001, before: null, after: { type: 'LINE', layer: '0', startPoint: { x: 1, y: 1 }, endPoint: { x: 2, y: 2 } } }], null, { remote: true });
  assert.ok(doc.items.has(777001));
  assert.deepEqual(hooks, ['remote']);
  // çıkınca düzenleme yeniden çalışır
  review.setActive(false, { quiet: true });
  const n = doc.order.length;
  doc.addEntities('sonra', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 9 }, endPoint: { x: 1, y: 9 } }]);
  assert.equal(doc.order.length, n + 1);
  assert.equal(doc.undo(), 'sonra');
  registry.commitHooks.splice(offHook - 1, 1);
  offChange();
});

// ---------------------------------------------------------------- katmanlar

test('katman görünürlüğü inceleme sırasında geçici: çıkışta yalnız off / frozen eski hâline döner (nesne kimliği korunur)', () => {
  const layers = new Map([['0', { name: '0', color: 7, off: false, frozen: false, locked: false }], ['A', { name: 'A', color: 1, off: true, locked: true }]]);
  const ref0 = layers.get('0');
  const snap = snapshotLayers(layers);
  ref0.off = true; ref0.frozen = true; ref0.extra = 1;
  layers.get('A').off = false; layers.get('A').frozen = true; // A'da frozen alanı girişte yoktu
  layers.get('A').color = 5; // ör. eşten gelen katman tablosu değişikliği: korunur
  layers.set('YENI', { name: 'YENI', color: 3, off: false });
  const n = restoreLayers(layers, snap);
  assert.equal(n, 2);
  assert.deepEqual([...layers.keys()], ['0', 'A', 'YENI'], 'inceleme sırasında eklenen katman silinmez');
  assert.equal(layers.get('0'), ref0, 'aynı nesne');
  assert.deepEqual(ref0, { name: '0', color: 7, off: false, frozen: false, locked: false, extra: 1 });
  assert.deepEqual(layers.get('A'), { name: 'A', color: 5, off: true, locked: true });
  assert.equal(restoreLayers(layers, snap), 0);
  layers.delete('A'); // inceleme sırasında silinen katman yeniden yaratılmaz
  assert.equal(restoreLayers(layers, snap), 0);
  assert.equal(layers.has('A'), false);
  assert.deepEqual(snapshotLayers(null), []);
  assert.equal(restoreLayers(null, snap), 0);
});

test('ortak çalışma: inceleme sırasında eşin yeni katmandaki nesnesi ve katmanı çıkışta korunur', () => {
  const doc = sampleDoc();
  const H = fakeHost(doc);
  setHost(H.host);
  review.setActive(true, { quiet: true });
  doc.layers.get('0').off = true; // kullanıcı gizledi (geçici)
  doc.commit('uzak', [{ id: 888001, before: null, after: { type: 'LINE', layer: 'YENI', startPoint: { x: 0, y: 0 }, endPoint: { x: 3, y: 3 } } }], null, { remote: true });
  assert.ok(doc.layers.has('YENI'));
  review.setActive(false, { quiet: true });
  assert.ok(doc.layers.has('YENI'), 'eşin katmanı silinmemeli');
  assert.equal(doc.items.get(888001)?.e.layer, 'YENI');
  assert.ok(doc.layers.get('0').off !== true, 'yerel görünürlük değişikliği geri alındı');
});

test('setActive: katman anlık görüntüsü, VCREVIEW eşlemesi, body sınıfı olmadan da palet modu görür', () => {
  const doc = sampleDoc();
  doc.layers.get('0').off = false;
  const H = fakeHost(doc);
  setHost(H.host);
  review.setActive(false, { quiet: true });
  assert.equal(review.setActive(true), true);
  assert.equal(review.isReviewActive(), true);
  assert.equal(Number(getSysvar('VCREVIEW')), 1);
  assert.equal(palette.isReviewMode(), true);
  doc.layers.get('0').off = true; // kullanıcı katmanı gizledi
  assert.equal(review.setActive(true), false, 'zaten açık');
  setSysvar('VCREVIEW', 0); // SETVAR ile kapatma
  assert.equal(review.isReviewActive(), false);
  assert.equal(doc.layers.get('0').off, false, 'katman eski hâline döndü');
  assert.equal(H.renders(), 1);
  setSysvar('VCREVIEW', 1);
  assert.equal(review.isReviewActive(), true);
  review.setActive(false);
  assert.ok(H.msgs.some((m) => /İnceleme modu açık/.test(m)) && H.msgs.some((m) => /kapandı/.test(m)));
});

test('komut süzgeci: inceleme modunda yasak komut çalışmaz, izinli komut ve mod dışı her şey çalışır', () => {
  const doc = sampleDoc();
  const H = fakeHost(doc);
  setHost(H.host);
  review.setActive(false, { quiet: true });
  H.host.editor.run('L');
  review.setActive(true, { quiet: true });
  H.host.editor.run('L');
  H.host.editor.run('ERASE');
  H.host.editor.run('U');
  H.host.editor.run('DI');
  H.host.editor.run('INCELE');
  assert.deepEqual(H.ran, ['L', 'DI', 'INCELE']);
  assert.ok(H.msgs.some((m) => /bu komut kullanılamaz: L/.test(m)));
  review.setActive(false, { quiet: true });
});

// ---------------------------------------------------------------- cihaz ve otomatik başlatma

test('detectDevice: kaba işaretçi + kısa kenar ≤ 560 px telefon (yatay da), fareyle dar pencere masaüstü', () => {
  assert.equal(detectDevice({ width: 390, height: 844, coarse: true }), 'phone');
  assert.equal(detectDevice({ width: 844, height: 390, coarse: true }), 'phone');
  assert.equal(detectDevice({ width: 820, height: 1180, coarse: true }), 'tablet');
  assert.equal(detectDevice({ width: 1180, height: 820, coarse: true }), 'tablet');
  assert.equal(detectDevice({ width: 400, height: 800, coarse: false }), 'desktop');
  assert.equal(detectDevice({}), 'desktop');
});

test('shouldAutoStart: telefonda dosya açılınca başlar; boş yeni çizim, tablet ve masaüstü varsayılanda başlamaz', () => {
  assert.equal(shouldAutoStart({ policy: 1, device: 'phone', entityCount: 5 }), true);
  assert.equal(shouldAutoStart({ policy: 1, device: 'phone', entityCount: 0 }), false);
  assert.equal(shouldAutoStart({ policy: 1, device: 'tablet', entityCount: 5 }), false);
  assert.equal(shouldAutoStart({ policy: 1, device: 'desktop', entityCount: 5 }), false);
  assert.equal(shouldAutoStart({ policy: 2, device: 'desktop', entityCount: 5 }), true);
  assert.equal(shouldAutoStart({ policy: 0, device: 'phone', entityCount: 5 }), false);
  assert.equal(shouldAutoStart({ policy: 1, device: 'phone', entityCount: 5, active: true }), false);
  assert.equal(Number(getSysvar('VCREVIEWAUTO')), 1, 'varsayılan: telefonda');
});

test('telefonda dosya açılınca mod kendiliğinden başlar (load olayı); boş yeni çizimde ve masaüstünde başlamaz', async () => {
  const saved = globalThis.window;
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const line = { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } };
  const load = (doc, entities) => doc.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities, header: {} }, 'a.dxf');
  try {
    review.setActive(false, { quiet: true });
    const doc = new CadDocument();
    const H = fakeHost(doc);
    setHost(H.host); // registerInit → load dinleyicisi bu belgeye bağlanır
    globalThis.window = { innerWidth: 390, innerHeight: 844, matchMedia: (q) => ({ matches: q === '(pointer: coarse)' }) };
    load(doc, []); // boş yeni çizim
    await tick();
    assert.equal(review.isReviewActive(), false, 'boş çizim dosya açma sayılmaz');
    load(doc, [line]);
    await tick();
    assert.equal(review.isReviewActive(), true, 'telefonda dosya açılınca mod açılır');
    assert.ok(H.msgs.some((m) => /kendiliğinden/.test(m)));
    review.setActive(false, { quiet: true });
    // masaüstü (fare): açılmaz
    globalThis.window = { innerWidth: 400, innerHeight: 800, matchMedia: () => ({ matches: false }) };
    load(doc, [line]);
    await tick();
    assert.equal(review.isReviewActive(), false);
    // VCREVIEWAUTO=0: telefonda da açılmaz
    setSysvar('VCREVIEWAUTO', 0);
    globalThis.window = { innerWidth: 390, innerHeight: 844, matchMedia: (q) => ({ matches: q === '(pointer: coarse)' }) };
    load(doc, [line]);
    await tick();
    assert.equal(review.isReviewActive(), false);
  } finally {
    setSysvar('VCREVIEWAUTO', 1);
    if (saved === undefined) delete globalThis.window; else globalThis.window = saved;
    review.setActive(false, { quiet: true });
  }
});

test('createThrottle: aynı ileti süre içinde bir kez', () => {
  let now = 0;
  const th = createThrottle(1000, () => now);
  assert.equal(th('a'), true);
  assert.equal(th('a'), false);
  assert.equal(th('b'), true);
  now = 1001;
  assert.equal(th('a'), true);
});

test('INCELE komutu ve değişkenler kayıtlı; komut adları çevrilmez', () => {
  for (const c of ['INCELE', 'İNCELE', 'INCELEME', 'REVIEW']) assert.equal(registry.commands[c], 'reviewmode', c);
  assert.equal(typeof registry.actions.reviewmode, 'function');
  assert.equal(getSysvar('VCREVIEW'), 0);
});

// ---------------------------------------------------------------- yardımcı

function fakeHost(doc) {
  const msgs = [], ran = [];
  let renders = 0;
  const editor = { doc, sel: new Set(), cancel() {}, run(c) { ran.push(String(c).trim()); } };
  const host = {
    app: { message: (m) => msgs.push(m), aliases: {}, inLayout: false, layoutIndex: -1 }, editor, renderer: { request() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, toast: (m) => msgs.push(m), renderLayers: () => { renders++; },
  };
  return { host, msgs, ran, renders: () => renders };
}
