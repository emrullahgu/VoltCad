// Görünüm küpü eklentisi (src/ext/viewcube.js) — inceleme düzeltmeleri için regresyon testleri.
// Tarayıcı yok: küçük sahte DOM + gerçek three.js kamerası ile eklenti örneği kurulur.
import { test } from 'node:test';
import assert from 'node:assert';
import * as THREE from 'three';
import { registry } from '../src/ext-api.js';
import '../src/ext/viewcube.js';

// ---------------------------------------------------------------- sahte DOM
class El {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase(); this.ownerDocument = doc; this.children = []; this.parent = null; this.listeners = {}; this.attrs = {};
    this.style = { setProperty() {} };
    const set = new Set();
    this.classList = { add: (...c) => c.forEach((x) => set.add(x)), remove: (...c) => c.forEach((x) => set.delete(x)), contains: (c) => set.has(c), toggle: (c, f) => ((f ?? !set.has(c)) ? set.add(c) : set.delete(c)) };
  }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((g) => g !== f); }
  setAttribute(k, v) { this.attrs[k] = v; if (k === 'id') this.id = v; if (k === 'disabled') this.disabled = true; if (k === 'class') String(v).split(/\s+/).forEach((c) => this.classList.add(c)); }
  set innerHTML(v) { this._html = v; }
  append(...kids) { for (const c of kids) { if (c instanceof El) { c.parent = this; this.children.push(c); } else this.children.push(String(c)); } }
  remove() {
    if (!this.parent) return;
    if (this.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = this.ownerDocument.body;
    this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null;
  }
  contains(n) { for (; n; n = n.parent) if (n === this) return true; return false; }
  get isConnected() { return this.ownerDocument.body.contains(this) || this.ownerDocument.head.contains(this); }
  querySelector(sel) { for (const c of this.children) if (c instanceof El) { if (c.tagName === sel.toUpperCase()) return c; const r = c.querySelector(sel); if (r) return r; } return null; }
  focus() { this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body; }
  getContext() { return new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === 'measureText' ? () => ({ width: 10 }) : () => {}), set: (t, k, v) => { t[k] = v; return true; } }); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 120, height: 120 }; }
  setPointerCapture() {} releasePointerCapture() {}
}
function makeDoc() {
  const W = { devicePixelRatio: 1, matchMedia: () => ({ matches: true }), requestAnimationFrame: (f) => setTimeout(() => f(Date.now()), 0), cancelAnimationFrame: (h) => clearTimeout(h) };
  const D = { defaultView: W, listeners: {} };
  D.createElement = (t) => new El(t, D);
  D.head = new El('head', D); D.body = new El('body', D); D.activeElement = D.body;
  D.getElementById = (id) => { const find = (n) => { for (const c of n.children) if (c instanceof El) { if (c.id === id) return c; const r = find(c); if (r) return r; } return null; }; return find(D.head) || find(D.body); };
  D.addEventListener = (t, f) => { (D.listeners[t] ||= []).push(f); };
  D.removeEventListener = (t, f) => { D.listeners[t] = (D.listeners[t] || []).filter((g) => g !== f); };
  return D;
}
/** Olay kabarcıklanması: hedeften köke; durdurulmadıysa pencereye (main.js genel klavye işleyicisi) ulaşır */
function fire(target, type, props = {}) {
  let stopped = false;
  const e = { type, target, button: 0, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, stopPropagation() { stopped = true; }, ...props };
  for (let n = target; n && !stopped; n = n.parent) for (const f of n.listeners[type] || []) f(e);
  return { e, reachedWindow: !stopped };
}

function makeViewer() {
  const D = makeDoc();
  const container = new El('div', D); D.body.append(container);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1e6); camera.up.set(0, 0, 1);
  const controls = { target: new THREE.Vector3(0, 0, 0), addEventListener() {}, removeEventListener() {}, update() { camera.lookAt(this.target); camera.updateMatrixWorld(); return false; } };
  const v = { container, camera, controls, persp: camera, isOrtho: false, doc: { name: 'inceleme.dxf' }, scene: { background: null }, render() {}, view() {}, setProjection() {}, fitBox: null, box: null };
  const look = (x, y, z) => { camera.position.set(x, y, z); controls.update(); };
  look(-1000, -1000, 900);
  const addon = registry.view3dAddons.at(-1);
  const inst = addon(v);
  const root = container.children.find((c) => c instanceof El && c.classList.contains('vc-root'));
  return { D, v, inst, root, look, camera };
}
const dirOf = (camera) => camera.position.clone().normalize();
const tick = () => new Promise((r) => setTimeout(r, 0));

test('NAVVCUBE G: 3B açıkken görünüm yeniden kurulmaz, geçerli görünüm ana görünüm olur', async () => {
  const { inst, look, camera } = makeViewer();
  try {
    look(1000, 0, 0); // SAĞ görünüm
    let toggles = 0; const msgs = [];
    const ed = { finishTool() {}, app: { in3D: true, toggle3D: async () => { toggles++; look(-1000, -1000, 900); }, message: (m) => msgs.push(m) } };
    assert.ok(registry.tools.navvcube(ed).onValue('G'));
    await tick();
    assert.equal(toggles, 0, 'toggle3D çağrılmamalı (build() kamerayı izometriğe sıfırlar)');
    assert.deepEqual(msgs, []);
    look(0, -1000, 0); // başka bir görünüme geç
    inst.home(); // azaltılmış hareket: anında
    const d = dirOf(camera);
    assert.ok(d.x > 0.999 && Math.abs(d.y) < 1e-6 && Math.abs(d.z) < 1e-6, `ana görünüm SAĞ olmalı: ${d.toArray()}`);
    // H: 3B açıkken de yeniden kurmaz
    assert.ok(registry.tools.navvcube(ed).onValue('H'));
    await tick();
    assert.equal(toggles, 0);
  } finally { inst.dispose(); }
});

test('NAVVCUBE H/G: 3B kapalıyken önce 3B görünüm açılır', async () => {
  const { inst } = makeViewer();
  try {
    let toggles = 0;
    const ed = { finishTool() {}, app: { in3D: false, toggle3D: async (on) => { assert.equal(on, true); toggles++; ed.app.in3D = true; }, message() {} } };
    registry.tools.navvcube(ed).onValue('H');
    await tick();
    assert.equal(toggles, 1);
  } finally { inst.dispose(); }
});

test('Görünüm küpü menüsü: Enter/Boşluk genel klavye işleyicisine (editor.enter) ulaşmaz; odak geri verilir', () => {
  const { D, inst, root } = makeViewer();
  try {
    const cmd = new El('input', D); D.body.append(cmd); cmd.focus();
    const canvas = root.children.find((c) => c.tagName === 'CANVAS');
    fire(canvas, 'contextmenu');
    const menu = root.children.find((c) => c instanceof El && c.classList.contains('vc-menu'));
    assert.ok(menu, 'menü açılmalı');
    const first = D.activeElement;
    assert.equal(first.tagName, 'BUTTON');
    assert.ok(menu.contains(first));
    assert.equal(fire(first, 'keydown', { key: 'Enter' }).reachedWindow, false);
    assert.equal(fire(first, 'keydown', { key: ' ' }).reachedWindow, false);
    // diğer tuşlar (ör. komut yazmaya başlama) engellenmez
    assert.equal(fire(first, 'keydown', { key: 'L' }).reachedWindow, true);
    // menü öğesi tıklanınca menü kapanır, odak komut satırına döner (gizli düğmede kalmaz)
    const persp = menu.children.find((c) => c instanceof El && c.children.includes('Perspektif izdüşüm'));
    fire(persp, 'click');
    assert.equal(root.children.some((c) => c instanceof El && c.classList.contains('vc-menu')), false);
    assert.equal(D.activeElement, cmd);
  } finally { inst.dispose(); }
});

test('Görünüm küpü düğmeleri fareyle odak almaz (sonraki Enter düğmeyi yeniden tetiklemez)', () => {
  const { inst, root } = makeViewer();
  try {
    const btns = root.children.filter((c) => c instanceof El && c.tagName === 'BUTTON');
    assert.equal(btns.length, 2);
    for (const b of btns) assert.equal(fire(b, 'mousedown').e.defaultPrevented, true);
    // klavyeyle odaklanmış düğmede Enter yalnız düğmeyi tetikler
    assert.equal(fire(btns[0], 'keydown', { key: 'Enter' }).reachedWindow, false);
  } finally { inst.dispose(); }
});
