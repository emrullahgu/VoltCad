// Çoklu platform (arayüz): platform algılama, ⌘/Ctrl kısayolları, macOS Ctrl+tık, kısayol etiketleri ve izleme yüzeyi.
// Gerçek macOS/Linux yok: navigator nesneleri ve olaylar sahte; platform setPlatform ile sabitlenir.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectPlatform, setPlatform, platform, isMac, isWindows, isLinux, isMod, isModClick, isMacCtrlClick, isSecondaryClick,
  isSnapMenuClick, undoRedoOf, shortcutLabel, localizeShortcuts, classifyWheel, looksLikeTrackpad, wheelPixels,
} from '../src/platform.js';
import { comboFromEvent } from '../src/palettes.js';

afterEach(() => setPlatform(null));

const key = (k, mods = {}) => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
const click = (mods = {}) => ({ button: 0, pointerType: 'mouse', ctrlKey: false, metaKey: false, shiftKey: false, ...mods });

test('detectPlatform: userAgentData önce, sonra navigator.platform, userAgent, process.platform', () => {
  assert.equal(detectPlatform({ userAgentData: { platform: 'macOS' }, platform: 'Win32' }), 'mac');
  assert.equal(detectPlatform({ platform: 'MacIntel', maxTouchPoints: 0 }), 'mac');
  assert.equal(detectPlatform({ platform: 'MacIntel', maxTouchPoints: 5 }), 'ios'); // iPadOS masaüstü kipi
  assert.equal(detectPlatform({ platform: 'iPhone' }), 'ios');
  assert.equal(detectPlatform({ platform: 'Win32' }), 'win');
  assert.equal(detectPlatform({ userAgentData: { platform: 'Windows' } }), 'win');
  assert.equal(detectPlatform({ platform: 'Linux x86_64' }), 'linux');
  assert.equal(detectPlatform({ userAgentData: { platform: 'Linux' } }), 'linux');
  assert.equal(detectPlatform({ platform: '', userAgent: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64) Electron/39' }), 'linux');
  assert.equal(detectPlatform({ platform: 'Linux armv8l', userAgent: 'Mozilla/5.0 (Linux; Android 14)' }), 'android');
  assert.equal(detectPlatform({ platform: '', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit' }), 'mac');
  assert.equal(detectPlatform(null, { platform: 'darwin' }), 'mac');
  assert.equal(detectPlatform(null, { platform: 'linux' }), 'linux');
  assert.equal(detectPlatform(null, { platform: 'win32' }), 'win');
  assert.equal(detectPlatform(null, null), 'other');
});

test('setPlatform geçersiz kılar; null gerçek algılamaya döner', () => {
  setPlatform('mac'); assert.equal(platform(), 'mac'); assert.ok(isMac()); assert.ok(!isWindows());
  setPlatform('linux'); assert.ok(isLinux()); assert.ok(!isMac());
  setPlatform('win'); assert.ok(isWindows());
  setPlatform(null); assert.equal(platform(), detectPlatform());
});

test('isMod: Windows/Linux yalnız Ctrl (Windows tuşu sayılmaz); macOS ⌘ ve Ctrl', () => {
  assert.ok(isMod(key('s', { ctrlKey: true }), false));
  assert.ok(!isMod(key('s', { metaKey: true }), false)); // Windows tuşu
  assert.ok(isMod(key('s', { metaKey: true }), true));
  assert.ok(isMod(key('s', { ctrlKey: true }), true)); // macOS'ta Ctrl de çalışır
  assert.ok(!isMod(key('s'), true));
  assert.ok(!isMod(null));
  setPlatform('mac'); assert.ok(isMod(key('z', { metaKey: true })));
  setPlatform('win'); assert.ok(!isMod(key('z', { metaKey: true })));
});

test('undoRedoOf: Ctrl/⌘+Z geri al; Ctrl+Y, Ctrl/⌘+Shift+Z ve ⌘Y yinele', () => {
  assert.equal(undoRedoOf(key('z', { ctrlKey: true }), false), 'undo');
  assert.equal(undoRedoOf(key('y', { ctrlKey: true }), false), 'redo');
  assert.equal(undoRedoOf(key('Z', { ctrlKey: true, shiftKey: true }), false), 'redo');
  assert.equal(undoRedoOf(key('z', { metaKey: true }), true), 'undo');
  assert.equal(undoRedoOf(key('z', { metaKey: true, shiftKey: true }), true), 'redo');
  assert.equal(undoRedoOf(key('y', { metaKey: true }), true), 'redo');
  assert.equal(undoRedoOf(key('z', { metaKey: true }), false), null); // Windows tuşu + Z
  assert.equal(undoRedoOf(key('z', { ctrlKey: true, altKey: true }), false), null); // AltGr
  assert.equal(undoRedoOf(key('x', { ctrlKey: true }), false), null);
});

test('macOS Ctrl+tık sağ tıktır: seçime ekleme değil, ikincil tık', () => {
  const ctrlClick = click({ ctrlKey: true });
  // macOS
  assert.ok(isMacCtrlClick(ctrlClick, true));
  assert.ok(isSecondaryClick(ctrlClick, true));
  assert.ok(!isModClick(ctrlClick, true)); // Ctrl+tık seçime eklemez
  assert.ok(isModClick(click({ metaKey: true }), true)); // ⌘+tık ekler
  assert.ok(!isMacCtrlClick(click({ ctrlKey: true, metaKey: true }), true));
  assert.ok(!isMacCtrlClick({ ...ctrlClick, pointerType: 'touch' }, true));
  // Windows / Linux: Ctrl+tık seçime ekler, sağ tık değildir
  assert.ok(!isMacCtrlClick(ctrlClick, false));
  assert.ok(!isSecondaryClick(ctrlClick, false));
  assert.ok(isModClick(ctrlClick, false));
  assert.ok(!isModClick(click({ metaKey: true }), false));
  // gerçek sağ tuş her yerde ikincil
  assert.ok(isSecondaryClick({ button: 2 }, false));
  assert.ok(isSecondaryClick({ button: 2 }, true));
  assert.ok(!isSecondaryClick({ button: 1 }, true));
});

test('OSNAP menüsü: Shift/Ctrl + sağ tık; macOS Ctrl+tık tek başına menü açmaz (düz sağ tık = Enter)', () => {
  assert.ok(isSnapMenuClick({ button: 2, shiftKey: true }, false));
  assert.ok(isSnapMenuClick({ button: 2, ctrlKey: true }, false));
  assert.ok(!isSnapMenuClick({ button: 2 }, false));
  assert.ok(!isSnapMenuClick(click({ ctrlKey: true }), false)); // Windows: Ctrl + sol tık
  assert.ok(!isSnapMenuClick(click({ ctrlKey: true }), true)); // macOS: Ctrl+tık = düz sağ tık
  assert.ok(isSnapMenuClick(click({ ctrlKey: true, shiftKey: true }), true));
  assert.ok(isSnapMenuClick({ button: 2, shiftKey: true }, true));
  assert.ok(isSnapMenuClick({ button: 2, ctrlKey: true }, true));
});

test('shortcutLabel: macOS Apple sırası ⌃⌥⇧⌘; diğer platformlarda aynen', () => {
  assert.equal(shortcutLabel('Ctrl+S', false), 'Ctrl+S');
  assert.equal(shortcutLabel('Ctrl+S', true), '⌘S');
  assert.equal(shortcutLabel('Ctrl+Shift+S', true), '⇧⌘S');
  assert.equal(shortcutLabel('Shift+Ctrl+S', true), '⇧⌘S');
  assert.equal(shortcutLabel('Ctrl+Alt+Shift+X', true), '⌥⇧⌘X');
  assert.equal(shortcutLabel('Ctrl+Enter', true), '⌘↩');
  assert.equal(shortcutLabel('Alt+F4', true), '⌥F4');
  assert.equal(shortcutLabel('Ctrl++', true), '⌘+');
  assert.equal(shortcutLabel('Ctrl+tık', true), '⌘+tık');
  assert.equal(shortcutLabel('PUBLISH', true), 'PUBLISH'); // komut adı
  assert.equal(shortcutLabel('F3', true), 'F3');
  assert.equal(shortcutLabel('Foo+S', true), 'Foo+S'); // tanınmayan değiştirici
});

test('localizeShortcuts: serbest metin (ipucu, ileti) macOS biçimine', () => {
  assert.equal(localizeShortcuts('Dosya aç (Ctrl+O)', true), 'Dosya aç (⌘O)');
  assert.equal(localizeShortcuts('Dosya aç (Ctrl+O)', false), 'Dosya aç (Ctrl+O)');
  assert.equal(localizeShortcuts('geri almak için Ctrl+Z', true), 'geri almak için ⌘Z');
  assert.equal(localizeShortcuts('Ctrl+Z / Ctrl+Y', true), '⌘Z / ⌘Y');
  assert.equal(localizeShortcuts('Ctrl+C/X/V (Excel ile), Ctrl+D aşağı doldur', true), '⌘C/X/V (Excel ile), ⌘D aşağı doldur');
  assert.equal(localizeShortcuts('(PICKSTYLE, Ctrl+Shift+A)', true), '(PICKSTYLE, ⇧⌘A)');
  assert.equal(localizeShortcuts('Metin (kaydetmek için Ctrl+Enter)', true), 'Metin (kaydetmek için ⌘↩)');
  assert.equal(localizeShortcuts('Ctrl+tık ile ekle', true), '⌘+tık ile ekle');
  assert.equal(localizeShortcuts('Shift+tık', true), 'Shift+tık'); // Ctrl/Alt içermeyen dokunulmaz
  assert.equal(localizeShortcuts('Ctrl+Alt kullanılamaz', true), 'Ctrl+Alt kullanılamaz'); // tuşsuz değiştirici çifti
  assert.equal(localizeShortcuts('', true), '');
  // idempotent
  const once = localizeShortcuts('Kaydet (Ctrl+S)', true);
  assert.equal(localizeShortcuts(once, true), once);
});

test('palettes.comboFromEvent: ⌘ kayıtlı "Ctrl" kısayoluyla eşleşir (macOS)', () => {
  assert.equal(comboFromEvent({ key: 'x', code: 'KeyX', metaKey: true, shiftKey: true }), 'Ctrl+Shift+X');
  // Option+X macOS'ta "≈" yazar; fiziksel tuş adı kullanıldığından kısayol yine X
  assert.equal(comboFromEvent({ key: '≈', code: 'KeyX', altKey: true }), 'Alt+X');
});

test('wheelPixels: satır / sayfa kipleri piksele çevrilir', () => {
  assert.deepEqual(wheelPixels({ deltaMode: 0, deltaX: 2, deltaY: -4 }), { dx: 2, dy: -4 });
  assert.deepEqual(wheelPixels({ deltaMode: 1, deltaX: 0, deltaY: 3 }), { dx: 0, dy: 99 });
  assert.deepEqual(wheelPixels({ deltaMode: 2, deltaY: 1 }, 600), { dx: 0, dy: 600 });
});

test('classifyWheel: fare tekerleği eski davranışla yakınlaştırır (Windows/Linux/macOS)', () => {
  for (const mac of [false, true]) {
    const w = classifyWheel({ deltaMode: 0, deltaX: 0, deltaY: 100, wheelDeltaY: -120 }, { mac });
    assert.equal(w.kind, 'zoom');
    assert.ok(Math.abs(w.f - Math.exp(-0.15)) < 1e-12);
  }
  const lines = classifyWheel({ deltaMode: 1, deltaX: 0, deltaY: 3 }, { mac: false }); // Firefox/Linux satır kipi
  assert.equal(lines.kind, 'zoom');
  assert.ok(Math.abs(lines.f - Math.exp(-99 * 0.0015)) < 1e-12);
  // Ctrl + fare tekerleği (büyük delta): eski katsayı
  const cw = classifyWheel({ deltaMode: 0, deltaY: 100, ctrlKey: true }, { mac: false });
  assert.ok(Math.abs(cw.f - Math.exp(-0.15)) < 1e-12);
});

test('classifyWheel: kıstırma (ctrlKey + küçük delta) güçlü yakınlaştırma; yön doğru', () => {
  const zin = classifyWheel({ deltaMode: 0, deltaY: -5, ctrlKey: true }, { mac: true });
  assert.equal(zin.kind, 'zoom'); assert.ok(zin.pinch); assert.ok(zin.f > 1);
  assert.ok(Math.abs(zin.f - Math.exp(0.05)) < 1e-12);
  const zout = classifyWheel({ deltaMode: 0, deltaY: 3.5, ctrlKey: true }, { mac: false }); // Windows hassas dokunmatik yüzey
  assert.ok(zout.f < 1 && zout.pinch);
  // eski katsayıyla aynı kıstırma 6,7 kat daha yavaştı
  assert.ok(Math.log(zin.f) / (5 * 0.0015) > 6);
});

test('classifyWheel: macOS iki parmak kaydırma → kaydır; oturum boyunca tür korunur', () => {
  const pan = classifyWheel({ deltaMode: 0, deltaX: 3, deltaY: 7 }, { mac: true, now: 1000 });
  assert.deepEqual(pan, { kind: 'pan', dx: -3, dy: -7 });
  const frac = classifyWheel({ deltaMode: 0, deltaX: 0, deltaY: 2.5 }, { mac: true });
  assert.equal(frac.kind, 'pan');
  const sig = classifyWheel({ deltaMode: 0, deltaX: 0, deltaY: 4, wheelDeltaY: -12 }, { mac: true });
  assert.equal(sig.kind, 'pan');
  // tam sayı, yatay bileşensiz, imzasız: önceki olay kaydırmaysa (180 ms içinde) kaydırma sürer
  const cont = classifyWheel({ deltaMode: 0, deltaX: 0, deltaY: 4 }, { mac: true, prev: { kind: 'pan', t: 1000 }, now: 1100 });
  assert.equal(cont.kind, 'pan');
  const later = classifyWheel({ deltaMode: 0, deltaX: 0, deltaY: 4 }, { mac: true, prev: { kind: 'pan', t: 1000 }, now: 1500 });
  assert.equal(later.kind, 'zoom');
  // yakınlaştırma oturumunda gelen yatay titreşim yakınlaştırmayı bölmez
  const keep = classifyWheel({ deltaMode: 0, deltaX: 1, deltaY: 100, wheelDeltaY: -120 }, { mac: true, prev: { kind: 'zoom', t: 1000 }, now: 1050 });
  assert.equal(keep.kind, 'zoom');
  // Windows/Linux'ta iki parmak kaydırma eski davranış: yakınlaştır
  assert.equal(classifyWheel({ deltaMode: 0, deltaX: 3, deltaY: 7 }, { mac: false }).kind, 'zoom');
});

test('looksLikeTrackpad: fare tekerleği imzası (wheelDeltaY 120 katı) izleme yüzeyi sayılmaz', () => {
  assert.ok(!looksLikeTrackpad({ deltaMode: 0, deltaX: 0, deltaY: 100, wheelDeltaY: -120 }));
  assert.ok(!looksLikeTrackpad({ deltaMode: 0, deltaX: 0, deltaY: 40, wheelDeltaY: -120 })); // macOS hızlandırılmış fare
  assert.ok(looksLikeTrackpad({ deltaMode: 0, deltaX: 0, deltaY: 4, wheelDeltaY: -12 }));
  assert.ok(!looksLikeTrackpad({ deltaMode: 1, deltaX: 1, deltaY: 3 }));
});
