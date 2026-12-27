// Aydınlatma görselleştirme eklentisi (src/ext/lightviz.js): sahte ana makineyle FOTOMETRİ → sonuç yayını → SAHTERENK /
// IZOLUKS / LVK / FOTOKATI akışı, proje verisinden yeniden kurulum ve 3B eklentisi. Veriler sentetiktir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, publishLightResult } from '../src/ext-api.js';
import '../src/ext/photometry.js';
import '../src/ext/lightviz.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { addFile } from '../src/light/phfile.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const isoText = (I = 1000) => ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => I / 10)], flux: 10000 });
function el(tag, attrs = {}, ...kids) {
  return { tag, attrs, kids: kids.flat().filter((k) => k != null), value: attrs.value ?? '', checked: !!attrs.checked, files: [],
    append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); }, replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, click() {} };
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : (n.kids || []).map(text).join(''));
function find(n, pred, out = []) { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; }
const button = (root, label) => find(root, (n) => n.tag === 'button' && text(n).includes(label))[0];

function setup(project = { ext: {} }) {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL');
  const msgs = [], dialogs = [];
  const ed = {
    doc, sel: new Set(), ucs: { a: 0 }, finished: null,
    run(n) { const a = registry.commands[String(n).toUpperCase()] || n; if (registry.actions[a]) registry.actions[a](this, H.app); else this.tool = registry.tools[a]?.(this); },
    finishTool(m) { this.finished = m ?? ''; this.tool = null; },
  };
  const H = {
    app: { inLayout: false, message: (m) => msgs.push(m) }, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; },
    h: el, toast: (m) => msgs.push(m), fmt: (v, d = 2) => (Number.isFinite(+v) ? (+v).toFixed(d) : '—'), renderLayers() {},
    openDlg: (build) => new Promise((resolve) => { const f = el('form'); dialogs.push(f); build(f, resolve, () => {}); }),
    project: () => project, saveProject() {}, unitMm: () => 1, saveBlob: async (...a) => { H.saved = a; return a[0]; },
  };
  ed.app = H.app;
  setHost(H);
  return { doc, ed, H, project, msgs, dialogs };
}
const ins = (x, y) => ({ type: 'INSERT', layer: 'E-AYDINLATMA', colorIndex: 256, name: 'VC_ARMATUR_PANEL', insertionPoint: { x, y, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0 });

/** FOTOMETRİ ile 4 × 4 m alanda iki armatür hesaplar (Hesapla → sonuç yayını) */
function runPhotometry(ctx) {
  const { doc, ed, project, dialogs } = ctx;
  const ids = doc.addEntities('armatür', [ins(1000, 2000), ins(3000, 2000),
    { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }] }]);
  ed.sel = new Set(ids);
  ed.run('FOTOMETRI');
  const S = project.ext.photometry;
  S.types.push({ id: 'A', hash: addFile(S, 'iso.ldt', isoText()), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  Object.assign(S.params, { Hm: 2.8, wp: 0.8, MF: 0.8, spacing: 0.5, measure: 'Eh', name: 'Oda 1' });
  button(dialogs.at(-1), 'Hesapla').attrs.onclick();
}

test('komut adları ve menü: LVK, SAHTERENK, IZOLUKS, FOTOKATI (Türkçe takma adlarla); kanca kayıtlı', () => {
  for (const c of ['LVK', 'POLARLVK', 'ISIKDAGILIMI', 'LDC']) assert.equal(registry.commands[c], 'lvk');
  for (const c of ['SAHTERENK', 'FALSECOLOR', 'RENKHARITA']) assert.equal(registry.commands[c], 'falsecolor');
  for (const c of ['IZOLUKS', 'ISOLUX', 'ESAYDINLIK']) assert.equal(registry.commands[c], 'isolux');
  for (const c of ['FOTOKATI', 'PHOTOSOLID']) assert.equal(registry.commands[c], 'photosolid');
  for (const k of ['LVK', 'SAHTERENK', 'IZOLUKS', 'FOTOKATI']) assert.ok(registry.menu.some((m) => m.kbd === k), k);
  assert.ok(registry.lightResultHooks.length >= 1);
  assert.ok(registry.tools.lvk_place);
});

test('sonuç yoksa SAHTERENK / IZOLUKS / FOTOKATI bilgi verir; hatalı kanca diğerlerini durdurmaz', () => {
  const { ed, msgs } = setup();
  ed.run('SAHTERENK'); ed.run('IZOLUKS'); ed.run('FOTOKATI');
  assert.equal(msgs.filter((m) => /Önce FOTOMETRİ/.test(m)).length, 3);
  registry.lightResultHooks.unshift(() => { throw new Error('bozuk'); });
  const warn = console.warn; const warned = [];
  console.warn = (...a) => warned.push(a);
  try { publishLightResult({}); } finally { registry.lightResultHooks.shift(); console.warn = warn; }
  assert.equal(warned.length, 1, 'hatalı kanca uyarıyla atlandı');
});

test('FOTOMETRİ → SAHTERENK: SOLID hücreleri + lejant E-AYD-RENK katmanında, dolgular en altta; ayarlar projede', () => {
  const ctx = setup();
  runPhotometry(ctx);
  const { doc, ed, dialogs, project } = ctx;
  const L = project.ext.lightviz.last;
  assert.ok(L && L.field.nx === 8 && L.field.ny === 8, 'son sonuç saklandı (0,5 m ızgara)');
  assert.equal(L.insts.length, 2); assert.equal(L.name, 'Oda 1');
  ed.run('SAHTERENK');
  const dlg = dialogs.at(-1);
  assert.ok(text(dlg).includes('8×8 düğüm'), text(dlg));
  Object.assign(project.ext.lightviz.settings, { steps: 5, palette: 'cividis', out2d: 'solid', legend: true });
  button(dlg, 'Çizime yaz').attrs.onclick();
  const ents = [...doc.items.values()].map((it) => it.e).filter((e) => e.layer === 'E-AYD-RENK');
  const sol = ents.filter((e) => e.type === 'SOLID');
  assert.ok(sol.length >= 5 + 1, `SOLID: ${sol.length}`);
  assert.ok(sol.every((e) => e.colorIndex === 257 && Number.isInteger(e.color)));
  assert.ok(ents.some((e) => e.type === 'TEXT' && /Eh \[lx\]/.test(e.text)), 'lejant başlığı');
  assert.ok(doc.layers.has('E-AYD-RENK'));
  const first = doc.items.get(doc.order[0]).e;
  assert.equal(first.type, 'SOLID', 'dolgular çizim sırasında en altta');
  // yazma ve çizim sırası tek geri alma adımıdır; yinelenince dolgular yine en altta
  const renk = () => [...doc.items.values()].filter((it) => it.e.layer === 'E-AYD-RENK').length, say = renk();
  doc.undo(); assert.equal(renk(), 0); doc.redo(); assert.equal(renk(), say);
  assert.equal(doc.items.get(doc.order[0]).e.type, 'SOLID', 'yinele: dolgular en altta');
  // IMAGE çıktısı
  ed.run('SAHTERENK');
  project.ext.lightviz.settings.out2d = 'image'; project.ext.lightviz.settings.legend = false;
  button(dialogs.at(-1), 'Çizime yaz').attrs.onclick();
  const img = [...doc.items.values()].map((it) => it.e).find((e) => e.type === 'IMAGE');
  assert.ok(img && /^data:image\/png;base64,/.test(img._src));
  assert.deepEqual([img.position.x, img.position.y], [0, 0]);
});

test('IZOLUKS: otomatik Ē düzeyi, etiketli yumuşatılmış eğriler E-AYD-IZOLUKS katmanında', () => {
  const ctx = setup();
  runPhotometry(ctx);
  const { doc, ed, dialogs, project } = ctx;
  ed.run('IZOLUKS');
  const dlg = dialogs.at(-1);
  assert.ok(/\(Ē\)/.test(text(dlg)), text(dlg));
  Object.assign(project.ext.lightviz.settings, { isoTextH: 0.1, isoSmooth: 2, isoLabels: true });
  button(dlg, 'Çizime yaz').attrs.onclick();
  const ents = [...doc.items.values()].map((it) => it.e).filter((e) => e.layer === 'E-AYD-IZOLUKS');
  assert.ok(ents.some((e) => e.type === 'LWPOLYLINE'));
  assert.ok(ents.some((e) => e.type === 'LWPOLYLINE' && e.lineweight === 50), 'Ē eğrisi kalın');
  assert.ok(ents.some((e) => e.type === 'TEXT'));
});

test('IZOLUKS: aynı adlı iki oda birbirinin eğrilerini silmez; aynı oda yeniden yazılınca eskisi kalkar', () => {
  const ctx = setup();
  runPhotometry(ctx);
  const { doc, ed, dialogs, project } = ctx;
  const say = () => [...doc.items.values()].filter((it) => it.e.layer === 'E-AYD-IZOLUKS').length;
  const yaz = () => { ed.run('IZOLUKS'); button(dialogs.at(-1), 'Çizime yaz').attrs.onclick(); return say(); };
  const a = yaz(); assert.ok(a > 0);
  assert.equal(yaz(), a, 'aynı oda: eskisinin yerine geçer');
  const ids = doc.addEntities('oda 2', [ins(21000, 2000), ins(23000, 2000), { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [[20000, 0], [24000, 0], [24000, 4000], [20000, 4000]].map(([x, y]) => ({ x, y })) }]);
  ed.sel = new Set(ids); ed.run('FOTOMETRI'); project.ext.photometry.params.name = 'Oda 1';
  button(dialogs.at(-1), 'Hesapla').attrs.onclick();
  assert.equal(yaz(), 2 * a, 'öbür odanın eğrileri durur');
});

test('LVK: polar önizleme SVG’si, SVG kaydı ve çizime yerleştirme (E-AYD-LVK); koni diyagramı yalnız SVG', async () => {
  const ctx = setup();
  runPhotometry(ctx);
  const { doc, ed, dialogs, H, msgs, project } = ctx;
  ed.run('LVK');
  const dlg = dialogs.at(-1);
  const view = find(dlg, (n) => typeof n.innerHTML === 'string')[0];
  assert.ok(view && /^<svg /.test(view.innerHTML) && view.innerHTML.includes('C0 – C180'));
  assert.ok(text(dlg).includes('cd/klm'));
  await button(dlg, 'SVG kaydet').attrs.onclick();
  assert.match(H.saved[0], /^LVK_A_polar\.svg$/); assert.match(H.saved[1], /<svg/);
  project.ext.lightviz.settings.lvkSize = 1;
  button(dlg, 'Çizime yerleştir').attrs.onclick();
  assert.ok(ed.tool, 'yerleştirme aracı');
  ed.tool.onPoint([10000, 0]);
  const ents = [...doc.items.values()].map((it) => it.e).filter((e) => e.layer === 'E-AYD-LVK');
  const circ = ents.filter((e) => e.type === 'CIRCLE');
  assert.ok(circ.length >= 3 && circ.every((e) => e.center.x === 10000));
  assert.equal(Math.max(...circ.map((e) => e.radius)), 1000, '1 m (mm çizimde 1000)');
  assert.ok(/LVK: \d+ nesne/.test(ed.finished));
  // koni
  ed.run('LVK');
  const d2 = dialogs.at(-1);
  project.ext.lightviz.settings.lvkKind = 'cone';
  const sel = find(d2, (n) => n.tag === 'select' && n.kids.some((k) => k.attrs?.value === 'cone'))[0];
  sel.attrs.onchange({ target: { value: 'cone' } });
  const v2 = find(d2, (n) => typeof n.innerHTML === 'string')[0];
  assert.match(v2.innerHTML, /D = 2·h·tan γ½/);
  button(d2, 'Çizime yerleştir').attrs.onclick();
  assert.ok(msgs.some((m) => /yalnız SVG/.test(m)));
});

test('proje verisinden yeniden kurulum (JSON gidiş-dönüş) ve 3B eklentisi: düzlem, duvar ve fotometrik katı ağları', async () => {
  const ctx = setup();
  runPhotometry(ctx);
  // proje kaydı → yeni oturum (bellek sonucu farklı nesne)
  const saved = JSON.parse(JSON.stringify(ctx.project));
  const c2 = setup(saved);
  Object.assign(saved.ext.lightviz.settings, { show3d: true, walls: true, solids: false, wallH: 2.8 });
  c2.ed.run('FOTOKATI');
  assert.equal(saved.ext.lightviz.settings.solids, true);
  assert.ok(c2.msgs.some((m) => /Fotometrik katı açık \(2 armatür/.test(m)), c2.msgs.join(' | '));
  // 3B eklentisi: sahte görüntüleyici (three dinamik içe aktarılır)
  const THREE = await import('three');
  const scene = new THREE.Scene();
  let renders = 0;
  const v = { scene, render() { renders++; } };
  const addon = registry.view3dAddons.map((fn) => fn(v)).find((a) => a?.rebuild);
  for (let i = 0; i < 50 && !scene.children.length; i++) await new Promise((r) => setTimeout(r, 5));
  const g = scene.children.find((o) => o.name === 'lightviz');
  assert.ok(g, '3B grup eklendi');
  // 1 düzlem + 4 duvar + 2 katı
  assert.equal(g.children.length, 7);
  const plane = g.children[0].geometry.getAttribute('position');
  assert.equal(plane.count, 64); assert.equal(plane.getZ(0), 800, 'çalışma düzlemi 0,8 m (mm)');
  const solid = g.children[6].geometry.getAttribute('position');
  // izotrop katı: merkez (3000, 2000, 2800) çevresinde yarıçap 0,5 m
  const d = Math.hypot(solid.getX(0) - 3000, solid.getY(0) - 2000, solid.getZ(0) - 2800);
  assert.ok(Math.abs(d - 500) < 1e-3, `katı yarıçapı ${d}`);
  assert.ok(renders > 0);
  addon.dispose();
  assert.equal(g.parent, null);
});
