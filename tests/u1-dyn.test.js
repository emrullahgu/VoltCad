// Ü1.5 (ürünleşme planı §8.1): dinamik giriş (DYN, F12) — DYNMODE/DYNPROMPT/DYNPICOORDS/DYNPIFORMAT/DYNDIGRIP,
// işaretçi girişi ve boyut girişi alanları (Tab, kilit), ikinci noktada göreli koordinat (# mutlak, @ göreli),
// "<45" açı geçersiz kılma, doğrudan mesafe, Esc temiz durum, ↓ seçenek listesi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { SYSVARS } from '../src/sysvars.js';
import {
  DYN_BITS, isNum, numText, dynFlags, fieldKind, pointInputText, parseAngleOverride, displayAngle, sideAngle, lockPoint, DynFields,
} from '../src/cmdline/dyn.js';
import { __dyninput } from '../src/ext/dyninput.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const nearP = (p, q, eps = 1e-6) => { if (typeof eps !== 'number') eps = 1e-6; near(p[0], q[0], eps); near(p[1], q[1], eps); };
const ents = (doc, type) => [...doc.items.values()].map((it) => it.e).filter((e) => !type || e.type === type);

function mkEditor(doc = new CadDocument()) {
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-100, -100, 100, 100], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y],
    request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const msgs = [];
  const app = { renderer, doc, message: (m, err) => msgs.push([m, !!err]), prompt() {}, onTool() {} };
  const ed = new Editor(app);
  ed.otrack = false; ed.polar = false; ed.ortho = false; ed.osnap = false;
  return { ed, doc, msgs, app };
}
const lastLine = (doc) => { const l = ents(doc, 'LINE').at(-1); return [[l.startPoint.x, l.startPoint.y], [l.endPoint.x, l.endPoint.y]]; };
const fakeInput = (value = '') => ({ value, select() {} });
const key = (k, o = {}) => ({ key: k, shiftKey: !!o.shift, ctrlKey: false, altKey: false, metaKey: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} });
/** DYN arayüzünden yazma: tuşlar onCmdKey'den geçer, Enter'da komut satırı editor.input'a gider (main.js gibi) */
function typeDyn(ed, input, s) {
  for (const ch of s) {
    const ev = key(ch);
    __dyninput.onCmdKey(ev, ed, input);
    if (!ev.defaultPrevented) input.value += ch;
  }
}
function tab(ed, input, shift = false) { const ev = key('Tab', { shift }); __dyninput.onCmdKey(ev, ed, input); return ev.defaultPrevented; }
function enter(ed, input) {
  __dyninput.onCmdKey(key('Enter'), ed, input);
  const v = input.value; input.value = '';
  __dyninput.st.key = ''; // form submit dinleyicisi
  ed.input(v);
  return v;
}
const move = (ed, x, y) => { ed.updateCursor(x, y); };

// ---------------------------------------------------------------- saf mantık
test('DYN bayrakları ve alan türü: DYNMODE bitleri, DYNPICOORDS, DYNPIFORMAT', () => {
  assert.deepEqual(DYN_BITS, { POINTER: 1, DIM: 2 });
  const get = (m) => (n) => m[n];
  let f = dynFlags({ dyn: true }, get({}));
  assert.equal(f.bits, 3); assert.ok(f.pointer && f.dim && f.prompt); assert.equal(f.picoords, 0);
  assert.equal(dynFlags({ dyn: false, dynBits: 3 }).on, false);
  assert.equal(fieldKind(dynFlags({ dyn: false }), { pointPrompt: true, hasBase: true }), null, 'F12 kapalı');
  assert.equal(fieldKind(f, { pointPrompt: true, hasBase: false }), 'xy', 'ilk nokta: X/Y');
  assert.equal(fieldKind(f, { pointPrompt: true, hasBase: true }), 'polar', 'ikinci nokta: uzunluk/açı');
  assert.equal(fieldKind(f, { pointPrompt: false, hasBase: true }), 'single', 'sayı/seçenek istemi');
  f = dynFlags({ dyn: true, dynBits: 1 }, get({ DYNPIFORMAT: 1 }));
  assert.equal(fieldKind(f, { pointPrompt: true, hasBase: true }), 'rxy', 'boyut girişi kapalı, kartezyen: göreli X/Y');
  f = dynFlags({ dyn: true, dynBits: 1 }, get({ DYNPIFORMAT: 1, DYNPICOORDS: 1 }));
  assert.equal(fieldKind(f, { pointPrompt: true, hasBase: true }), 'xy');
  f = dynFlags({ dyn: true, dynBits: 2 }, get({}));
  assert.equal(fieldKind(f, { pointPrompt: true, hasBase: false }), 'single', 'işaretçi girişi kapalı: ilk noktada alan yok');
  assert.equal(dynFlags({ dyn: true }, get({ DYNPROMPT: 0 })).prompt, false);
});

test('işaretçi girişi metni: ikinci noktada göreli varsayılan, # mutlak, @ göreli, * dünya', () => {
  const R = { hasBase: true, relative: true };
  assert.equal(pointInputText('10,5', R), '@10,5');
  assert.equal(pointInputText('10, 5 ,2', R), '@10,5,2');
  assert.equal(pointInputText('10<30', R), '@10<30');
  assert.equal(pointInputText('#10,5', R), '#10,5');
  assert.equal(pointInputText('@10,5', R), '@10,5');
  assert.equal(pointInputText('*10,5', R), '*10,5');
  assert.equal(pointInputText('10', R), '10', 'doğrudan mesafe');
  assert.equal(pointInputText('C', R), 'C', 'seçenek');
  assert.equal(pointInputText('10,5', { hasBase: false, relative: true }), '10,5', 'ilk nokta mutlak');
  assert.equal(pointInputText('10,5', { hasBase: true, relative: false }), '10,5', 'DYNPICOORDS=1');
  assert.equal(parseAngleOverride('<45'), 45);
  assert.equal(parseAngleOverride('< 22,5'), 22.5);
  assert.equal(parseAngleOverride('<-30'), -30);
  assert.equal(parseAngleOverride('10<45'), null);
  assert.equal(parseAngleOverride('<'), null);
  assert.ok(isNum('2.5') && isNum('-3') && isNum('.5') && !isNum('2,5') && !isNum('') && !isNum('1e3'));
  assert.equal(numText(0.1 + 0.2), '0.3');
});

test('açı alanı imlecin bulunduğu yarıda ölçülür (AutoCAD): 0–180 gösterilir, alttayken 30 → 330°', () => {
  near(displayAngle([1, 1]), 45);
  near(displayAngle([1, -1]), 45);
  near(displayAngle([-1, 0]), 180);
  assert.equal(sideAngle(30, [1, 1]), 30);
  assert.equal(sideAngle(30, [1, -1]), -30);
  assert.equal(sideAngle(200, [1, -1]), 200, '180 üstü olduğu gibi');
  assert.equal(sideAngle(-45, [1, 1]), -45);
});

test('imleç kilidi: uzunluk çember, açı ışın, ikisi sabit nokta, X/Y (mutlak ve göreli)', () => {
  const b = [10, 10];
  nearP(lockPoint({ len: 5 }, b, [20, 10]), [15, 10]);
  nearP(lockPoint({ len: 5 }, b, [10, 30]), [10, 15]);
  const a45 = Math.PI / 4;
  nearP(lockPoint({ a: a45 }, b, [20, 10]), [15, 15]);
  nearP(lockPoint({ a: a45 }, b, [0, 0]), [10, 10], 'ışının arkası tabana kenetlenir');
  nearP(lockPoint({ a: 0, len: 7 }, b, [-50, 3]), [17, 10]);
  nearP(lockPoint({ x: 3 }, null, [8, 9]), [3, 9], 'mutlak X tabansız da');
  nearP(lockPoint({ y: 2, rel: true }, b, [8, 9]), [8, 12]);
  nearP(lockPoint({ y: 2, rel: true }, null, [8, 9]), [8, 9]);
  // UCS dönüşümü verilirse X/Y UCS'de
  const toU = (w) => [w[1], -w[0]], toW = (u) => [-u[1], u[0]]; // 90° döndürülmüş UCS
  nearP(lockPoint({ x: 4 }, null, [1, 1], { toU, toW }), [1, 4]);
});

test('alanlar: Tab yazılanı kilitler ve geçer, boş Tab kilidi çözer, Enter girdiyi kurar', () => {
  const ctx = { base: [0, 0], cursor: [10, -10], toU: (v) => v, hasBase: true, relative: true };
  const F = new DynFields('polar');
  assert.equal(F.n, 2);
  assert.deepEqual(F.compose('', ctx), { enter: true });
  assert.deepEqual(F.compose('25', ctx), { text: '25' }, 'yalnız uzunluk: doğrudan mesafe');
  assert.equal(F.tab('25', ctx), '');
  assert.equal(F.active, 1); assert.ok(F.f[0].locked);
  assert.deepEqual(F.lock(), { len: 25 });
  assert.deepEqual(F.compose('30', ctx), { text: '@25<-30' }, 'imleç altta: 30 → -30');
  assert.deepEqual(F.compose('', ctx), { text: '25' }, 'açı yazılmadı: kilitli uzunluk imleç yönünde');
  assert.equal(F.tab('30', ctx), '25', 'kilitli alana dönülünce değeri gelir');
  assert.equal(F.f[1].abs, -30);
  const lk = F.lock();
  near(lk.a, -30 * Math.PI / 180); assert.equal(lk.len, undefined, 'etkin alan kilit vermez');
  assert.deepEqual(F.compose('40', ctx), { text: '@40<-30' }, 'kilitli açı korunur');
  assert.equal(F.tab('', ctx), '30', 'boşaltılan uzunluk kilidi çözülür');
  assert.equal(F.f[0].locked, false);
  const G = new DynFields('polar');
  G.tab('', ctx); // boş Tab: yalnız geçiş
  assert.equal(G.active, 1); assert.equal(G.anyLocked, false);
  const c2 = { ...ctx, cursor: [10, 10] };
  assert.deepEqual(G.compose('45', c2), { text: `@${numText(Math.hypot(10, 10))}<45` }, 'yalnız açı: uzunluk imlecin ışın üzerindeki izdüşümü');
  assert.equal(G.tab('abc', ctx), null, 'sayı olmayan girdide Tab işlenmez');
  assert.deepEqual(G.compose('C', ctx), { text: 'C' });
  assert.deepEqual(G.compose('10,5', ctx), { text: '@10,5' });
});

test('X/Y alanları: virgül ve Tab Y alanına geçer, eksik değer imleçten, 3B z', () => {
  const ctx = { base: null, cursor: [7, 8], toU: (v) => v, hasBase: false, relative: true };
  const F = new DynFields('xy');
  assert.equal(F.comma('12', ctx), '');
  assert.equal(F.active, 1);
  assert.deepEqual(F.compose('3', ctx), { text: '12,3' });
  assert.deepEqual(F.compose('', ctx), { text: '12,8' }, 'Y imleçten');
  assert.deepEqual(F.compose('3,4', ctx), { text: '12,3,4' }, '3B');
  assert.equal(F.comma('5', ctx), null, 'Y alanında virgül olağan');
  const H = new DynFields('xy');
  assert.deepEqual(H.compose('', ctx), { enter: true });
  assert.deepEqual(H.live(ctx), [7, 8]);
  const R = new DynFields('rxy');
  const rc = { base: [1, 1], cursor: [4, 6], toU: (v) => v, hasBase: true, relative: true };
  assert.deepEqual(R.live(rc), [3, 5]);
  R.tab('2', rc);
  assert.deepEqual(R.compose('', rc), { text: '@2,5' });
  assert.deepEqual(R.lock(), { x: 2, rel: true });
  const A = new DynFields('xy');
  A.tab('2', { ...rc });
  assert.deepEqual(A.compose('9', { ...rc }), { text: '#2,9' }, 'tabanlı mutlak X/Y (DYNPICOORDS=1): # öneki');
  const S = new DynFields('single');
  assert.equal(S.tab('5'), null);
  assert.deepEqual(S.compose('2,5', ctx), { text: '2,5' }, 'tek alanda metin olduğu gibi');
});

// ---------------------------------------------------------------- sistem değişkenleri
test('DYNMODE bitleri ve DYN değişkenleri (AutoCAD varsayılanları)', () => {
  const { ed, app } = mkEditor();
  SYSVARS.bindContext({ editor: ed, app, doc: app.doc });
  try {
    ed.dyn = true; ed.dynBits = 3;
    assert.equal(SYSVARS.get('DYNMODE'), 3);
    SYSVARS.set('DYNMODE', 1);
    assert.equal(ed.dynBits, 1); assert.equal(ed.dyn, true);
    SYSVARS.set('DYNMODE', -2);
    assert.equal(ed.dyn, false); assert.equal(SYSVARS.get('DYNMODE'), -2);
    ed.dyn = true; // F12
    assert.equal(SYSVARS.get('DYNMODE'), 2);
    SYSVARS.set('DYNMODE', 0); ed.dyn = true;
    assert.equal(SYSVARS.get('DYNMODE'), 3, '0 iken F12: 3 ile açılır');
    assert.throws(() => SYSVARS.set('DYNMODE', 4));
    assert.equal(SYSVARS.get('DYNPROMPT'), 1);
    assert.equal(SYSVARS.get('DYNPICOORDS'), 0);
    assert.equal(SYSVARS.get('DYNPIFORMAT'), 0);
    assert.equal(SYSVARS.get('DYNDIGRIP'), 31);
    assert.throws(() => SYSVARS.set('DYNPICOORDS', 2));
  } finally { SYSVARS.bindContext(null); ed.dynBits = 3; }
});

// ---------------------------------------------------------------- editör tümleşimi
test('# öneki mutlak, "<45" açı geçersiz kılma: imleç ışına kilitlenir, doğrudan mesafe ışın boyunca, tek seferlik', () => {
  const { ed, doc, msgs } = mkEditor();
  ed.run('L'); ed.input('10,10'); ed.input('#20,10');
  assert.deepEqual(lastLine(doc), [[10, 10], [20, 10]]);
  ed.input('<90');
  assert.match(msgs.at(-1)[0], /90/);
  move(ed, 50, 13);
  nearP(ed.cursor, [20, 13], 1e-9);
  assert.equal(ed.alignHit?.paths[0].src, 'lock');
  ed.input('5');
  nearP(lastLine(doc)[1], [20, 15]);
  assert.equal(ed.inputLock, null, 'tek seferlik');
  move(ed, 30, 15);
  nearP(ed.cursor, [30, 15]);
  ed.input('<45'); move(ed, 40, 15);
  near(ed.cursor[0] - 20, ed.cursor[1] - 15);
  ed.cancel();
  assert.equal(ed.inputLock, null, 'Esc temiz durum');
  ed.run('L'); ed.input('<45');
  assert.equal(msgs.at(-1)[1], true, 'taban yokken açı geçersiz kılma hata');
  ed.cancel();
});

test('DYN arayüzü: ikinci noktada "x,y" göreli, Tab ile uzunluk/açı, kilitli uzunluk imleci çembere bağlar', () => {
  const { ed, doc } = mkEditor();
  ed.dyn = true; ed.dynBits = 3;
  const input = fakeInput();
  ed.run('L');
  typeDyn(ed, input, '10,10'); assert.equal(enter(ed, input), '10,10', 'ilk nokta mutlak');
  typeDyn(ed, input, '5,0'); assert.equal(enter(ed, input), '@5,0');
  assert.deepEqual(lastLine(doc), [[10, 10], [15, 10]]);
  typeDyn(ed, input, '#0,0'); enter(ed, input);
  assert.deepEqual(lastLine(doc)[1], [0, 0]);
  // uzunluk 10, Tab, açı 90 (imleç üstte)
  move(ed, 1, 5);
  typeDyn(ed, input, '10');
  assert.ok(tab(ed, input));
  assert.equal(ed.inputLock?.len, 10);
  move(ed, 0, 3);
  nearP(ed.cursor, [0, 10], 1e-9);
  typeDyn(ed, input, '90'); assert.equal(enter(ed, input), '@10<90');
  nearP(lastLine(doc)[1], [0, 10]);
  assert.equal(ed.inputLock, null, 'nokta kabulünde kilit biter');
  // imleç tabanın altında: 30 yazmak 330° (−30)
  move(ed, 5, 0);
  typeDyn(ed, input, '4'); tab(ed, input); typeDyn(ed, input, '30');
  assert.equal(enter(ed, input), '@4<-30');
  nearP(lastLine(doc)[1], [4 * Math.cos(-Math.PI / 6), 10 - 2]);
  // yalnız uzunluk + Enter: doğrudan mesafe (imleç yönünde)
  const b = lastLine(doc)[1];
  move(ed, b[0] + 3, b[1]);
  typeDyn(ed, input, '2'); enter(ed, input);
  nearP(lastLine(doc)[1], [b[0] + 2, b[1]]);
  // seçenek yine çalışır
  const n = ents(doc, 'LINE').length;
  typeDyn(ed, input, 'U'); assert.equal(enter(ed, input), 'U', 'seçenek dönüştürülmez');
  assert.equal(ents(doc, 'LINE').length, n - 1, 'Geri al son parçayı siler');
  ed.cancel();
  // Esc: kilit ve alanlar sıfırlanır
  ed.run('L'); ed.input('0,0');
  typeDyn(ed, input, '7'); tab(ed, input);
  assert.equal(ed.inputLock?.len, 7);
  __dyninput.onCmdKey(key('Escape'), ed, input);
  ed.cancel();
  assert.equal(ed.inputLock, null);
  assert.equal(__dyninput.st.fields, null);
});

test('DYN arayüzü: ilk noktada X/Y alanları (virgül Y alanına geçer, X kilidi), DYNPICOORDS=1 mutlak', () => {
  const { ed, doc, app } = mkEditor();
  ed.dyn = true; ed.dynBits = 3;
  const input = fakeInput();
  ed.run('L');
  move(ed, 40, 50);
  typeDyn(ed, input, '3');
  __dyninput.onCmdKey(key(','), ed, input); // virgül alan değiştirir
  assert.equal(input.value, '');
  assert.equal(ed.inputLock?.x, 3);
  nearP(ed.cursor, [3, 50]);
  typeDyn(ed, input, '4'); assert.equal(enter(ed, input), '3,4');
  typeDyn(ed, input, '1,1'); enter(ed, input);
  assert.deepEqual(lastLine(doc), [[3, 4], [4, 5]]);
  ed.cancel();
  SYSVARS.bindContext({ editor: ed, app, doc: app.doc });
  try {
    SYSVARS.set('DYNPICOORDS', 1);
    ed.run('L'); ed.input('0,0');
    typeDyn(ed, input, '2,2'); assert.equal(enter(ed, input), '2,2', 'mutlak');
    assert.deepEqual(lastLine(doc), [[0, 0], [2, 2]]);
    ed.cancel();
  } finally { SYSVARS.set('DYNPICOORDS', 0); SYSVARS.bindContext(null); }
});

test('DYN kapalıyken (F12) yazılan koordinat mutlak kalır; betik/LISP girdisi dönüştürülmez', () => {
  const { ed, doc } = mkEditor();
  ed.dyn = false;
  const input = fakeInput();
  ed.run('L'); ed.input('1,1');
  typeDyn(ed, input, '2,2'); assert.equal(enter(ed, input), '2,2');
  assert.deepEqual(lastLine(doc), [[1, 1], [2, 2]]);
  ed.dyn = true;
  ed.input('5,5'); // doğrudan editor.input (betik yolu): mutlak
  assert.deepEqual(lastLine(doc)[1], [5, 5]);
  ed.cancel();
});

test('DYN istem metni: komut adı ve [seçenekler] imleçte gösterilmez, varsayılan kalır', () => {
  const { ed } = mkEditor();
  ed.run('L'); ed.input('0,0'); ed.input('1,0'); ed.input('2,1');
  const s = __dyninput.promptText(ed);
  assert.ok(!s.includes('['), s);
  assert.ok(!s.includes('—'), s);
  assert.ok(ed.promptOptions().length >= 2, '↓ listesi için seçenekler');
  ed.cancel();
});

// ---------------------------------------------------------------- inceleme düzeltmeleri (u1-5-dyn-fix)
test('X/Y alanında yalnız sayı: canlı Y eklenmez (eski sayı istemleri ve doğrudan mesafe metni olduğu gibi alır)', () => {
  const ctx = { base: null, cursor: [37.25, 120], toU: (v) => v, hasBase: false, relative: true };
  assert.deepEqual(new DynFields('xy').compose('5', ctx), { text: '5' });
  assert.deepEqual(new DynFields('rxy').compose('5', { ...ctx, base: [0, 0], hasBase: true }), { text: '5' });
  const F = new DynFields('xy');
  F.tab('', ctx); // boş Tab: Y alanına geçiş, kilit yok
  assert.deepEqual(F.compose('5', ctx), { text: '37.25,5' }, 'Y alanında yazılan sayı: X imleçten');
});

test('DYN açıkken eski araçların sayı istemleri: ÇOKGEN "5", BÖL "5", SEMBOL "45" bozulmaz', () => {
  const { ed, doc } = mkEditor();
  ed.dyn = true; ed.dynBits = 3;
  const input = fakeInput();
  // ÇOKGEN: kenar sayısı 5 → beşgen, merkez yazılan noktada
  ed.run('POLYGON');
  move(ed, 37.25, 120.3);
  __dyninput.sync(ed);
  assert.equal(__dyninput.st.kind, 'single', 'kenar sayısı istemi tek alanlı');
  typeDyn(ed, input, '5'); assert.equal(enter(ed, input), '5');
  __dyninput.sync(ed);
  assert.equal(__dyninput.st.kind, 'xy', 'merkez noktası istemi X/Y');
  typeDyn(ed, input, '0,0'); enter(ed, input);
  ed.input(''); // [İçten/Dıştan] <İçten>
  typeDyn(ed, input, '10'); enter(ed, input);
  const pg = ents(doc, 'LWPOLYLINE').at(-1);
  assert.ok(pg, 'çokgen çizildi');
  assert.equal(pg.vertices.length, 5, 'beşgen');
  const cx = pg.vertices.reduce((s, v) => s + v.x, 0) / 5, cy = pg.vertices.reduce((s, v) => s + v.y, 0) / 5;
  near(cx, 0, 1e-9); near(cy, 0, 1e-9);
  // BÖL: parça sayısı 5 → 4 nokta
  ed.run('L'); ed.input('0,0'); ed.input('100,0'); ed.cancel();
  ed.run('DIVIDE');
  __dyninput.sync(ed);
  assert.equal(__dyninput.st.kind, 'single', 'nesne seçme istemi X/Y alanı göstermez');
  ed.input('50,0');
  move(ed, 37.25, 120);
  __dyninput.sync(ed);
  assert.equal(__dyninput.st.kind, 'single', 'parça sayısı istemi tek alanlı');
  typeDyn(ed, input, '5'); assert.equal(enter(ed, input), '5');
  assert.equal(ents(doc, 'POINT').length, 4);
  // SEMBOL: yerleştirme noktası isteminde yalnız sayı açıdır, X koordinatı değil
  ed.run('symbol:VC_PRIZ_TOPRAKLI');
  move(ed, 37.25, 120);
  __dyninput.sync(ed);
  assert.equal(__dyninput.st.kind, 'xy', 'yerleştirme noktası X/Y');
  const n = ents(doc, 'INSERT').length;
  typeDyn(ed, input, '45'); assert.equal(enter(ed, input), '45');
  assert.equal(ents(doc, 'INSERT').length, n, 'açı yazmak sembol yerleştirmez');
  typeDyn(ed, input, '3,4'); enter(ed, input);
  const ins = ents(doc, 'INSERT').at(-1);
  assert.deepEqual([ins.insertionPoint.x, ins.insertionPoint.y], [3, 4]);
  near(ins.rotation, Math.PI / 4);
  ed.cancel();
});

test('DSETTINGS: iki DYN girişi de kapalı → DYNMODE 0 (DYN kapanır); F12 3 ile açar', () => {
  const { ed, app } = mkEditor();
  const ctx = { editor: ed, app, doc: app.doc };
  SYSVARS.bindContext(ctx);
  const set = (n, v) => SYSVARS.set(n, v, { ctx, source: 'test' });
  const fake = () => {
    const boxes = [];
    const cb = (checked) => { const el = { checked: !!checked }; boxes.push(el); return [el, {}]; };
    const radio = (_g, checked) => { const el = { checked: !!checked }; return [el, {}]; };
    return { boxes, o: { h: () => ({}), cb, radio } };
  };
  try {
    ed.dyn = true; ed.dynBits = 3;
    let { boxes, o } = fake();
    let pane = __dyninput.settingsPane(ed, o);
    assert.deepEqual(boxes.slice(0, 2).map((b) => b.checked), [true, true]);
    boxes[0].checked = false; boxes[1].checked = false;
    assert.deepEqual(pane.apply(set), { dyn: false }, 'çağıran ana DYN kutusuyla yeniden açmasın');
    assert.equal(ed.dyn, false);
    assert.equal(SYSVARS.get('DYNMODE'), 0);
    ({ boxes, o } = fake());
    __dyninput.settingsPane(ed, o);
    assert.deepEqual(boxes.slice(0, 2).map((b) => b.checked), [false, false], 'DYNMODE 0: iki kutu boş');
    ed.dyn = true; // F12
    __dyninput.sync(ed);
    assert.equal(ed.dynBits, 3, 'F12 DYNMODE 0 sonrası 3 ile açar');
    assert.equal(SYSVARS.get('DYNMODE'), 3);
    ({ boxes, o } = fake());
    pane = __dyninput.settingsPane(ed, o);
    boxes[1].checked = false;
    assert.equal(pane.apply(set), null);
    assert.equal(ed.dynBits, 1); assert.equal(ed.dyn, true);
    // DYN açık, bitler 0 (eski tercih): kutular etkin durumu (3) gösterir
    ed.dynBits = 0;
    ({ boxes, o } = fake());
    __dyninput.settingsPane(ed, o);
    assert.deepEqual(boxes.slice(0, 2).map((b) => b.checked), [true, true]);
  } finally { SYSVARS.bindContext(null); ed.dynBits = 3; }
});

test('eski uzunluk/açı etiketi DYN uzunluk/açı alanlarıyla çift gösterilmez; DYNMODE 1 kutupsal: imleç kutusunda (ppolar)', () => {
  const { ed, app } = mkEditor();
  const texts = [];
  const cx = new Proxy({}, { get: (_o, k) => (k === 'measureText' ? () => ({ width: 0 }) : k === 'fillText' ? (s) => texts.push(s) : () => {}), set: () => true });
  const labelOn = () => { texts.length = 0; ed.tool.preview(cx, app.renderer, [5, 5]); return texts.some((s) => s.includes('∠')); };
  SYSVARS.bindContext({ editor: ed, app, doc: app.doc });
  try {
    ed.dynUi = true; ed.dyn = true;
    ed.run('L'); ed.input('0,0');
    ed.dynBits = 3; assert.equal(labelOn(), false, 'boyut girişi');
    ed.dynBits = 0; assert.equal(labelOn(), false, 'DYN açık, bit 0 = 3');
    ed.dynBits = 1; assert.equal(labelOn(), false, 'yalnız işaretçi, kutupsal: alanlar imleç kutusunda');
    __dyninput.sync(ed);
    assert.equal(__dyninput.st.kind, 'ppolar');
    assert.equal(__dyninput.st.fields.n, 2);
    SYSVARS.set('DYNPIFORMAT', 1);
    assert.equal(labelOn(), true, 'kartezyen işaretçi girişi uzunluk göstermez: eski etiket kalır');
    ed.dyn = false; assert.equal(labelOn(), true, 'DYN kapalı');
    ed.cancel();
  } finally { SYSVARS.set('DYNPIFORMAT', 0); SYSVARS.bindContext(null); ed.dynBits = 3; ed.dynUi = false; }
  assert.equal(fieldKind(dynFlags({ dyn: true, dynBits: 1 }, () => undefined), { pointPrompt: true, hasBase: true }), 'ppolar');
  const P = new DynFields('ppolar');
  const c = { base: [0, 0], cursor: [3, 4], toU: (v) => v, hasBase: true, relative: true };
  near(P.live(c)[0], 5);
  P.tab('10', c);
  assert.deepEqual(P.lock(), { len: 10 });
  assert.deepEqual(P.compose('30', c), { text: '@10<30' });
});
