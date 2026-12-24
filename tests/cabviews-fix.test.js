// Pano görünüşleri inceleme düzeltmeleri: iletişim kutusu ayarlarının kalıcılığı (store() nesne kimliğini korur),
// NC.CAKISMA taramasının büyük Ø delikleri atlamaması, holeStations / aralık alt sınırı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { examplePanel } from '../src/panel.js';
import { ncModel, holeStations, normalizeNcSettings, MAX_STATIONS } from '../src/cabinet/ncdxf.js';
import { budget } from './_env.js';

const cabExt = await import('../src/ext/cabinet.js');
const ext = await import('../src/ext/cabviews.js');

function fakeH() {
  return (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
}
function findAll(n, pred, out = []) {
  if (!n || typeof n !== 'object') return out;
  if (pred(n)) out.push(n);
  for (const k of n.kids || n.items || []) findAll(k, pred, out);
  return out;
}
function setup() {
  const doc = new CadDocument();
  const project = { list: [examplePanel()], cur: 0, source: null };
  const ed = {
    doc, tool: null, app: { message() {} }, finishTool() { this.tool = null; },
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; if (registry.tools[n]) this.tool = registry.tools[n](this); else registry.actions[n]?.(this, {}); },
  };
  const H = {
    app: ed.app, editor: ed, doc, modelDoc: doc, h: fakeH(), fmt: String, toast() {}, saveBlob: async () => {},
    project: () => project, saveProject() {}, unitMm: () => 1, renderLayers() {},
    openDlg: (build) => new Promise((resolve) => { const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } }; H.lastDlg = f; build(f, resolve, () => {}); resolve(null); }),
  };
  setHost(H);
  cabExt._test.setCur(null);
  ext._test.setCur(null);
  const cab = cabExt.cabinetOf(project.list[0]);
  Object.assign(cab, { mode: 'manual', enclosure: { W: 600, H: 800, D: 250 } });
  cab.door = [{ tag: '-P1', x: 100, y: 600, W: 96, H: 96, D: 60 }];
  return { H, project };
}
const input = (H, k) => {
  const all = findAll({ kids: H.lastDlg.items }, (n) => n.attrs?.['data-k'] === k && typeof n.attrs.onchange === 'function');
  assert.ok(all.length, `data-k=${k}`);
  return all.at(-1);
};

test('iletişim kutusu: onay kutusu ve sayı alanı düzenlemeleri proje verisine yazılır (üç kip)', async () => {
  const { H, project } = setup();
  H.editor.run('PANOGORUNUSLER');
  await new Promise((r) => setTimeout(r, 0));
  input(H, 'side').attrs.onchange({ target: { checked: false } });
  assert.equal(project.ext.cabviews.view.side, false);
  input(H, 'th').attrs.onchange({ target: { value: '7' } });
  assert.equal(project.ext.cabviews.view.th, 7);
  assert.equal(project.ext.cabviews.view.side, false, 'yeniden kurulumdan sonra da korunur');

  H.editor.run('PANO3B');
  await new Promise((r) => setTimeout(r, 0));
  input(H, 'shell').attrs.onchange({ target: { checked: false } });
  assert.equal(project.ext.cabviews.view.shell, false);

  H.editor.run('DELIKDXF');
  await new Promise((r) => setTimeout(r, 0));
  input(H, 'rails').attrs.onchange({ target: { checked: false } });
  assert.equal(project.ext.cabviews.nc.rails, false);
  input(H, 'railPitch').attrs.onchange({ target: { value: '120' } });
  assert.equal(project.ext.cabviews.nc.railPitch, 120);
  assert.equal(project.ext.cabviews.nc.rails, false);
  const parts = findAll({ kids: H.lastDlg.items }, (n) => n.attrs?.['data-k'] === 'parts' && n.attrs.onchange);
  if (parts.length) { parts.at(-1).attrs.onchange({ target: { value: 'door' } }); assert.equal(project.ext.cabviews.nc.parts, 'door'); }
  // bilinmeyen anahtarlar ayıklanır, geçersiz değer normalleşir
  ext.panelState(project.list[0]);
  assert.equal(project.ext.cabviews.view.th >= 0.5, true);
});

const emptyVM = () => ({ plate: { x: 0, y: 0, W: 500, H: 700 }, enc: { W: 600, H: 800 }, rails: [], ducts: [], devices: [], door: [], plateDevs: [], doorDevs: [] });

test('NC.CAKISMA: x sırasında sonra gelen daha büyük Ø delik atlanmaz', () => {
  let m;
  try {
    m = ncModel(emptyVM(), { extra: { holes: [{ face: 'plate', x: 100, y: 100, d: 4.2 }, { face: 'plate', x: 107, y: 300, d: 4.2 }, { face: 'plate', x: 110, y: 100, d: 22.3 }] } });
  } catch (e) { assert.fail(`ncModel boş VM: ${e.message}`); }
  assert.ok(m.warnings.some((w) => w.code === 'NC.CAKISMA'), JSON.stringify(m.warnings));
  // uzak delikler uyarı vermez
  const m2 = ncModel(emptyVM(), { extra: { holes: [{ face: 'plate', x: 100, y: 100, d: 4.2 }, { face: 'plate', x: 200, y: 100, d: 22.3 }] } });
  assert.ok(!m2.warnings.some((w) => w.code === 'NC.CAKISMA'));
});

test('holeStations: sıfır / çok küçük aralık donmaz, delik sayısı sınırlı; ayarda aralık ≥ Ø + et', () => {
  const t0 = Date.now();
  const a = holeStations(200, 0, 25);
  assert.deepEqual(a, [25, 175]);
  const b = holeStations(1e6, 1e-9, 0);
  assert.equal(b.length, MAX_STATIONS);
  assert.ok(Date.now() - t0 < budget(1000));
  const s = normalizeNcSettings({ railPitch: 0.001, ductPitch: 0.001 });
  assert.equal(s.railPitch, s.railHoleD + s.minWeb);
  assert.equal(s.ductPitch, s.ductHoleD + s.minWeb);
  assert.equal(normalizeNcSettings({}).railPitch, 150);
});
