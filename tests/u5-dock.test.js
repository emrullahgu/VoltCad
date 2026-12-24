// Ü5.1 — dock modeli: yerleştirme, kapatma/yeniden açma, doğrulama, boyut, bırakma hedefleri, kısayollar, Modüller araması
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/ui/dock/model.js';
import { buildCatalog, filterCatalog, groupCatalog, PALETTES, RAIL, GROUPS } from '../src/ui/dock/palettes.js';
import { hasIcon } from '../src/ui/dock/icons.js';

const stackOf = (L, p) => M.findPalette(L, p)?.stack;
/** Her palet en çok bir yerde, boş yığın yok, etkin sekme yığında */
function sane(L) {
  const all = [...L.home, ...M.allStacks(L).flatMap((s) => s.tabs)];
  assert.equal(new Set(all).size, all.length);
  const ids = M.allStacks(L).map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of M.allStacks(L)) { assert.ok(s.tabs.length); assert.ok(s.tabs.includes(s.active)); }
}

test('varsayılan düzen: çekirdek paletler sağda (RTL: solda), komut satırı yerinde', () => {
  const L = M.defaultLayout();
  assert.deepEqual(L.zones.right.stacks[0].tabs, ['layers', 'props', 'x-modules']);
  assert.deepEqual(L.home, ['cmd']);
  assert.equal(M.defaultLayout({ rtl: true }).zones.left.stacks.length, 1);
  sane(L);
});

test('yerleştirme: yüzdür, bölge, sekme, bölme; boşalan yığın silinir', () => {
  const L = M.defaultLayout();
  const f = M.place(L, ['props'], { type: 'float', rect: { x: 10, y: 20, w: 300, h: 300 } });
  assert.equal(M.findStack(L, f).zone, null); sane(L);
  const b = M.place(L, ['props'], { type: 'zone', zone: 'bottom' });
  assert.equal(L.floats.length, 0);
  assert.equal(M.findStack(L, b).zone, 'bottom');
  const r = L.zones.right.stacks[0].id;
  M.place(L, ['props'], { type: 'split', sid: r, before: true });
  assert.deepEqual(L.zones.right.stacks.map((s) => s.tabs[0]), ['props', 'layers']);
  M.place(L, ['props'], { type: 'tab', sid: r, index: 1 });
  assert.deepEqual(L.zones.right.stacks[0].tabs, ['layers', 'props', 'x-modules']);
  assert.equal(stackOf(L, 'props').active, 'props');
  sane(L);
});

test('yerleştirme: aynı yığında sıralama, kendi üstüne bırakma, yığının tamamını komşuya taşıma', () => {
  const L = M.defaultLayout(), id = L.zones.right.stacks[0].id;
  M.place(L, ['layers'], { type: 'tab', sid: id });
  assert.deepEqual(L.zones.right.stacks[0].tabs, ['props', 'x-modules', 'layers']);
  assert.equal(M.place(L, ['layers', 'props', 'x-modules'], { type: 'split', sid: id, before: true }), id);
  assert.equal(L.zones.right.stacks.length, 1);
  const a = M.place(L, ['calc'], { type: 'zone', zone: 'right' });
  M.place(L, ['calc'], { type: 'split', sid: id, before: true });
  assert.deepEqual(L.zones.right.stacks.map((s) => s.active), ['calc', 'layers']);
  assert.ok(a); sane(L);
  // yüzen yığın bölünmez, bilinmeyen hedef yok sayılır
  const f = M.place(L, ['calc'], { type: 'float', rect: {} });
  assert.equal(M.place(L, ['props'], { type: 'split', sid: f, before: true }), null);
  assert.equal(M.place(L, ['props'], { type: 'tab', sid: 'yok' }), null);
  assert.ok(stackOf(L, 'props')); sane(L);
});

test('komut satırı: kapat → aç yerine döner; yalnız cmd home olabilir', () => {
  const L = M.defaultLayout();
  M.closePalette(L, 'cmd'); assert.equal(M.findPalette(L, 'cmd'), null);
  assert.deepEqual(M.openPalette(L, 'cmd'), { sid: null, opened: true });
  assert.deepEqual(L.home, ['cmd']);
  M.place(L, ['cmd'], { type: 'float', rect: { x: 5, y: 5, w: 600, h: 150 } });
  assert.deepEqual(L.home, []);
  M.closePalette(L, 'cmd'); M.openPalette(L, 'cmd');
  assert.equal(stackOf(L, 'cmd').rect.w, 600);
  M.place(L, ['cmd'], { type: 'home' }); assert.deepEqual(L.home, ['cmd']);
  M.place(L, ['props'], { type: 'home' }); assert.deepEqual(L.home, ['cmd']);
  sane(L);
});

test('kapatılan palet son yerine açılır: sekme sırası, bölge (yığın silindiyse), kip', () => {
  const L = M.defaultLayout();
  M.closePalette(L, 'props'); M.openPalette(L, 'props');
  assert.deepEqual(L.zones.right.stacks[0].tabs, ['layers', 'props', 'x-modules']);
  const id = M.place(L, ['calc'], { type: 'zone', zone: 'left' });
  M.setMode(L, id, 'auto');
  M.closePalette(L, 'calc'); assert.equal(L.zones.left.stacks.length, 0);
  // kapalıyken kimliği başkasına verilmez
  const other = M.place(L, ['find'], { type: 'float', rect: {} });
  assert.notEqual(other, id);
  const { sid } = M.openPalette(L, 'calc');
  assert.equal(M.findStack(L, sid).zone, 'left'); assert.equal(stackOf(L, 'calc').mode, 'auto');
  // hiç açılmamış palet yan bölgedeki ilk sabit yığına
  M.openPalette(L, 'lisp'); assert.equal(stackOf(L, 'lisp').id, stackOf(L, 'layers').id);
  // yan bölge daraltılmışsa açılınca görünür
  L.zones.right.hidden = true; M.openPalette(L, 'props'); assert.equal(L.zones.right.hidden, false);
  sane(L);
});

test('yığının tamamı kapatılıp açılınca yine tek yığında, aynı sekme sırasında toplanır (yapışık ve yüzen)', () => {
  const T = ['layers', 'props', 'x-modules'];
  for (const float of [false, true]) for (const off of [T, [...T].reverse(), ['props', 'layers', 'x-modules']]) for (const on of [T, [...T].reverse(), ['props', 'x-modules', 'layers']]) {
    let L = M.defaultLayout();
    if (float) M.place(L, T, { type: 'float', rect: { x: 10, y: 20, w: 300, h: 300 } });
    off.forEach((p) => M.closePalette(L, p));
    assert.equal(M.allStacks(L).length, 0);
    M.openPalette(L, 'lisp'); M.place(L, ['lisp'], { type: 'zone', zone: 'left' }); // araya başka yığın girer
    L = M.normalizeLayout(JSON.parse(JSON.stringify(L))); // yeniden başlatma
    on.forEach((p) => M.openPalette(L, p));
    assert.deepEqual((float ? L.floats : L.zones.right.stacks).map((s) => s.tabs), [T], `${off} / ${on}`);
    sane(L);
  }
});

test('otomatik gizli / küçük yüzen yığın kapatılıp açılınca kipini korur', () => {
  for (const mode of ['auto', 'min']) {
    const L = M.defaultLayout();
    M.setMode(L, M.place(L, ['layers', 'props'], { type: 'float', rect: { x: 10, y: 20, w: 300, h: 300 } }), mode);
    M.closePalette(L, 'layers'); M.closePalette(L, 'props');
    M.openPalette(L, 'props'); M.openPalette(L, 'layers');
    assert.deepEqual(L.floats.map((s) => [s.tabs, s.mode]), [[['layers', 'props'], mode]]);
  }
});

test('normalizeLayout: gidiş-dönüş, bozuk / bilinmeyen / yinelenen kayıt', () => {
  const known = new Set(['layers', 'props', 'calc', 'cmd']);
  const L = M.defaultLayout();
  M.place(L, ['props'], { type: 'float', rect: { x: 1, y: 2, w: 333, h: 444 } });
  M.closePalette(L, 'x-modules');
  const R = M.normalizeLayout(JSON.parse(JSON.stringify(L)), { known });
  assert.deepEqual(R.floats[0].rect, { x: 1, y: 2, w: 333, h: 444 });
  assert.equal(R.last['x-modules'], undefined); // artık olmayan eklenti
  for (const bad of [null, 3, 'x', [], {}, { v: 99, zones: {} }, { v: 1 }]) assert.deepEqual(M.normalizeLayout(bad, { known }).home, ['cmd']);
  const J = M.normalizeLayout({
    v: 1, home: ['cmd', 'props'], floats: [{ id: 's1', tabs: ['layers', 'calc'], rect: { x: NaN, w: -5 } }, null, { tabs: 'x' }],
    zones: { left: { size: 1e9, stacks: [{ id: 's1', tabs: ['layers', 'layers', '__proto__', 7], active: 'yok', mode: 'zıpla', weight: -1 }] }, right: { stacks: 'x' } },
    last: { props: { zone: 'uzay', index: -4 } }, pins: 'x',
  }, { known });
  sane(J);
  assert.deepEqual(J.zones.left.stacks[0].tabs, ['layers']);
  assert.equal(J.zones.left.stacks[0].mode, 'pin');
  assert.equal(J.zones.left.size, M.LIMITS.maxSize);
  assert.deepEqual(J.floats.map((s) => s.tabs), [['calc']]);
  assert.ok(J.floats[0].rect.w >= M.LIMITS.floatW);
  assert.deepEqual(J.home, ['cmd']);
  assert.doesNotThrow(() => M.openPalette(J, 'props'));
});

test('rastgele işlemler yerleşimi bozmaz', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const ids = ['layers', 'props', 'calc', 'find', 'cmd', 'lisp', 'x-modules'];
  const L = M.defaultLayout();
  for (let i = 0; i < 3000; i++) {
    const p = ids[rnd(ids.length)], st = M.allStacks(L), sid = st.length ? st[rnd(st.length)].id : 'yok';
    [
      () => M.closePalette(L, p), () => M.openPalette(L, p),
      () => M.place(L, [p], { type: 'zone', zone: M.ZONES[rnd(4)], index: rnd(3) }),
      () => M.place(L, [p, ids[rnd(ids.length)]], { type: 'tab', sid, index: rnd(4) }),
      () => M.place(L, [p], { type: 'split', sid, before: !rnd(2) }),
      () => M.place(L, [p], { type: 'float', rect: { x: rnd(500), y: rnd(500), w: 300, h: 300 } }),
      () => M.place(L, [p], { type: 'home' }), () => M.setMode(L, sid, M.MODES[rnd(3)]),
    ][rnd(8)]();
    sane(L);
  }
  const R = M.normalizeLayout(JSON.parse(JSON.stringify(L)));
  assert.deepEqual(M.allStacks(R).map((s) => s.tabs), M.allStacks(L).map((s) => s.tabs));
});

test('ölçüler: tuvale yer kalır, çift boyutlandırma toplamı korur, yüzen pencere ekranda kalır', () => {
  const L = M.defaultLayout();
  L.zones.left.size = 600; L.zones.right.size = 600;
  const s = M.zoneSizes(L, { w: 1000, h: 600 }, (z) => z === 'left' || z === 'right');
  assert.ok(s.left + s.right <= 1000 - M.LIMITS.canvasW + 1); assert.equal(s.top, 0);
  assert.equal(L.zones.left.size, 600); // kayıtlı ölçü değişmez
  const a = { weight: 1 }, b = { weight: 3 };
  M.resizePair(a, b, 100, { a: 100, b: 300 }); assert.ok(Math.abs(a.weight - 2) < 1e-9 && Math.abs(a.weight + b.weight - 4) < 1e-9);
  M.resizePair(a, b, 1e6, { a: 200, b: 200 }); assert.ok(b.weight > 0);
  const c = M.clampRect({ x: 5000, y: -300, w: 9000, h: 300 }, 1200, 800);
  assert.ok(c.x <= 1140 && c.y === 0 && c.w <= 1192);
  const r = M.resizeRect({ x: 100, y: 100, w: 300, h: 300 }, 'nw', 500, 500); // karşı köşe sabit
  assert.equal(r.x + r.w, 400); assert.equal(r.y + r.h, 400); assert.equal(r.w, M.LIMITS.floatW);
});

test('bırakma hedefleri: kenar düğmesi, yığın ortası / bölme, başlık = sekme, kenar bandı, boşluk = yüzen, home', () => {
  const canvas = { x: 100, y: 50, w: 800, h: 600 }, work = { x: 0, y: 50, w: 1200, h: 600 };
  const stacks = [{ sid: 's1', zone: 'right', rect: { x: 900, y: 50, w: 300, h: 600 }, own: false }];
  const env = (x, y, o = {}) => ({ canvas, work, stacks, home: { x: 0, y: 650, w: 1200, h: 60 }, canHome: false, x, y, ...o });
  const at = (x, y, o) => M.dropTarget(env(x, y, o));
  assert.deepEqual(at(133, 350), { type: 'zone', zone: 'left' });
  assert.deepEqual(at(500, 83), { type: 'zone', zone: 'top' });
  assert.deepEqual(at(1050, 350), { type: 'tab', sid: 's1' });
  assert.deepEqual(at(1050, 350 - 44), { type: 'split', sid: 's1', before: true });
  assert.deepEqual(at(1050, 350 + 44), { type: 'split', sid: 's1', before: false });
  assert.deepEqual(at(950, 60), { type: 'tab', sid: 's1' });
  assert.equal(at(500, 350), null);
  assert.equal(at(950, 200), null);
  assert.deepEqual(at(5, 200), { type: 'zone', zone: 'left' });
  assert.equal(at(600, 680), null);
  assert.deepEqual(at(600, 680, { canHome: true }), { type: 'home' });
  // kendi yığını hedef olmaz; önizleme alanı
  assert.equal(at(1050, 350, { stacks: [{ ...stacks[0], own: true }] }), null);
  const p = M.previewRect({ type: 'split', sid: 's1', before: false }, env(0, 0));
  assert.deepEqual(p, { x: 900, y: 350, w: 300, h: 300 });
  assert.equal(M.previewRect({ type: 'zone', zone: 'left' }, env(0, 0), () => 300).w, 300);
});

test('kısayollar: Ctrl+rakam, web Alt+rakam, AltGr / Shift / tekrar yok, AZERTY fiziksel tuş', () => {
  const k = (o) => ({ code: 'Digit1', key: '1', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...o });
  assert.equal(M.shortcutAction(k({ ctrlKey: true })), 'props');
  assert.equal(M.shortcutAction(k({ ctrlKey: true, code: 'Digit0', key: '0' })), 'clean');
  assert.equal(M.shortcutAction(k({ ctrlKey: true, code: 'Digit9', key: '9' })), 'cmd');
  assert.equal(M.shortcutAction(k({ ctrlKey: true, code: 'Digit2', key: 'é' })), 'x-dc');
  assert.equal(M.shortcutAction(k({ ctrlKey: true, code: 'Digit3', key: '3' })), 'x-palettes');
  assert.equal(M.shortcutAction(k({ ctrlKey: true, code: 'Digit8', key: '8' })), 'x-quickcalc');
  assert.equal(M.shortcutAction(k({ ctrlKey: true, code: 'Digit5', key: '5' })), null);
  assert.equal(M.shortcutAction(k({ altKey: true })), null);
  assert.equal(M.shortcutAction(k({ altKey: true }), { web: true }), 'props');
  assert.equal(M.shortcutAction(k({ altKey: true, ctrlKey: true }), { web: true }), null);
  assert.equal(M.shortcutAction(k({ ctrlKey: true, shiftKey: true })), null);
  assert.equal(M.shortcutAction(k({ ctrlKey: true, repeat: true })), null);
  assert.equal(M.shortcutAction(k({ ctrlKey: true, code: 'Numpad1' })), null);
  assert.equal(M.shortcutAction(k({ metaKey: true })), null);
  assert.equal(M.shortcutAction(k({ metaKey: true }), { mac: true }), 'props');
  assert.equal(M.shortcutAction(k({ ctrlKey: true, shiftKey: true, code: 'KeyH', key: 'H' })), 'hideall');
  assert.equal(M.shortcutAction(k({})), null);
  assert.equal(M.shortcutLabel('props'), 'Ctrl+1'); assert.equal(M.shortcutLabel('props', { web: true }), 'Alt+1');
});

test('Modüller: kayıtlı her sekme bir grupta ve simgeli; arama Türkçe harf istemez', async () => {
  const { registry } = await import('../src/ext-api.js');
  const fs = await import('node:fs');
  const keys = [];
  for (const f of fs.readdirSync(new URL('../src/ext/', import.meta.url))) {
    const s = fs.readFileSync(new URL('../src/ext/' + f, import.meta.url), 'utf8');
    for (const m of s.matchAll(/registerTab\(\{\s*key: '([^']+)'/g)) keys.push('x-' + m[1]);
  }
  assert.ok(keys.length > 10); assert.ok(registry.tabs);
  for (const k of keys.filter((x) => x !== 'x-ornek' && x !== 'x-modules')) assert.ok(PALETTES[k], `${k}: src/ui/dock/palettes.js PALETTES'te yok`);
  for (const [k, p] of Object.entries(PALETTES)) { assert.ok(hasIcon(k), k + ' simgesi'); assert.ok(GROUPS.some((g) => g.id === p.group)); }
  const cat = buildCatalog([...Object.keys(PALETTES).map((id) => ({ id, label: id })), { id: 'x-modules', label: 'Modüller' }, { id: 'x-yeni', label: 'Yeni eklenti' }]);
  assert.equal(filterCatalog(cat, 'KISA')[0].id, 'x-sc2');
  assert.equal(filterCatalog(cat, 'ozellik')[0].id, 'props');
  assert.equal(filterCatalog(cat, 'arc flash')[0].id, 'x-arc');
  assert.equal(filterCatalog(cat, 'zzz').length, 0);
  const g = groupCatalog(filterCatalog(cat, ''));
  assert.deepEqual(g.at(-1).items.map((p) => p.id), ['x-yeni']);
  assert.equal(g.flatMap((x) => x.items).length, cat.size - 1); // Modüller kendini listelemez
  for (const p of RAIL) assert.ok(cat.has(p));
});

test('palet komutları şeffaftır (kısayolları gibi komut sürerken de çalışır)', async () => {
  const { registry } = await import('../src/ext-api.js');
  const { isTransparentName } = await import('../src/cmdline/transparent.js');
  await import('../src/ext/dock.js'); await import('../src/ext/cmdwrap.js'); await import('../src/ext/palettes.js'); await import('../src/ext/designcenter.js');
  for (const c of ['CLEANSCREENON', 'CLEANSCREENOFF', 'TEMIZEKRAN', 'COMMANDLINE', 'COMMANDLINEHIDE', 'HIDEPALETTES', 'SHOWPALETTES', 'PROPERTIESCLOSE', 'LAYERCLOSE',
    'TOOLPALETTESCLOSE', 'ADCCLOSE', 'QCCLOSE', 'MODULLER', 'PALETDUZENI', 'TOOLPALETTES', 'ADCENTER']) assert.ok(isTransparentName(registry.commands[c]), c);
});

test('komutlar kayıtlı; dock yokken (Node) hata vermez; durum değişkenleri salt okunur', async () => {
  const { registry, getSysvar, setSysvar } = await import('../src/ext-api.js');
  await import('../src/ext/dock.js');
  for (const c of ['CLEANSCREENON', 'CLEANSCREENOFF', 'COMMANDLINE', 'COMMANDLINEHIDE', 'HIDEPALETTES', 'SHOWPALETTES', 'PROPERTIESCLOSE', 'MODULLER', 'PALETDUZENI']) {
    const id = registry.commands[c];
    assert.ok(registry.actions[id], c);
    assert.doesNotThrow(() => registry.actions[id]());
  }
  assert.equal(getSysvar('CLISTATE'), 1); assert.equal(getSysvar('OPMSTATE'), 0);
  assert.throws(() => setSysvar('CLEANSCREENSTATE', 1));
});
