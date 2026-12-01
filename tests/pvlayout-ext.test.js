// GESYERLES eklentisi (src/ext/pvlayout.js): sahte ana makineyle kayıtlar, seçimden geometri, çizime işleme (INSERT, katman,
// XDATA, geri alma), STRING tasarımı bağlantısı, metraj ve rapor bölümü
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';

const before = { boq: registry.boqSections.length, rs: registry.reportSections.length };
const ext = await import('../src/ext/pvlayout.js');

const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
function find(n, pred) {
  if (!n || typeof n !== 'object') return null;
  if (pred(n)) return n;
  for (const k of n.kids || n.items || []) { const r = find(k, pred); if (r) return r; }
  return null;
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));
const poly = (pts, closed = true, layer = '0') => ({ type: 'LWPOLYLINE', layer, colorIndex: 256, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });

function setup({ unitMm = 1 } = {}) {
  const doc = new CadDocument();
  const project = { list: [], ext: {} };
  const toasts = [];
  const ed = { doc, sel: new Set(), app: { message: (m, bad) => toasts.push([m, !!bad]), prompt() {} }, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, this.app); }, finishTool() {} };
  const H = {
    app: ed.app, editor: ed, renderer: { request() {} }, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, $: () => null,
    toast: (m, bad) => toasts.push([m, !!bad]), fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), renderLayers() {},
    project: () => project, saveProject() {}, unitMm: () => unitMm, autoClick: null,
    openDlg: (build) => new Promise((resolve) => {
      const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } };
      build(f, resolve, () => {});
      H.lastDlg = f;
      if (H.autoClick) { const b = find({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === H.autoClick); if (b) { b.attrs.onclick(); return; } }
      resolve(null);
    }),
  };
  setHost(H);
  return { H, doc, ed, project, toasts };
}

test('kayıtlar: komutlar, araç, hesap sekmesi, XDATA alanları, metraj ve rapor kancaları', () => {
  const c = registry.commands;
  for (const k of ['GESYERLES', 'FVYERLES', 'PVLAYOUT']) assert.equal(c[k], 'pvlayout', k);
  for (const k of ['GESSIRA', 'SIRAARALIGI', 'PVPITCH']) assert.equal(c[k], 'pvpitch', k);
  for (const k of ['GUNESKONUM', 'GÜNEŞKONUM', 'SUNPOS']) assert.equal(c[k], 'pvsun', k);
  assert.ok(registry.needsSel.has('pvlayout'));
  assert.equal(typeof registry.tools.pvlayout_target, 'function');
  assert.ok(registry.calcs.some((x) => x.key === 'pvlayout'));
  assert.ok(registry.xdataFields.some((f) => f.key === 'pvLayout') && registry.xdataFields.some((f) => f.key === 'pvString'));
  assert.ok(registry.boqSections.length >= before.boq + 1);
  assert.ok(registry.reportSections.includes(ext.reportSection) && registry.reportSections.length > before.rs);
  assert.ok(registry.menu.some((m) => m.kbd === 'GESYERLES'));
});

test('seçimden geometri: en büyük kapalı sınır, diğer kapalılar engel, açıklar yol; yerleşim çıktısı yok sayılır', () => {
  const g = ext.geomFromEntities([
    poly([[0, 0], [2000, 0], [2000, 2000], [0, 2000]]),
    poly([[0, 0], [30000, 0], [30000, 20000], [0, 20000]]),
    poly([[15000, -500], [15000, 20500]], false),
    { ...poly([[0, 0], [99999, 0], [99999, 99999]]), pvLayout: 'gy-9' },
    { type: 'TEXT' },
  ]);
  assert.equal(g.boundary.length, 4); assert.equal(g.boundary[1][0], 30000);
  assert.equal(g.obstacles.length, 1); assert.equal(g.paths.length, 1);
  assert.equal(ext.geomFromEntities([poly([[0, 0], [1, 1]], false)]), null);
});

test('GESYERLES: seçim → pencere → çizime işleme (mm çizim): INSERT sayısı = modül sayısı, katmanlar, blok, XDATA', async () => {
  const { H, doc, ed, project } = setup({ unitMm: 1 });
  const ids = doc.addEntities('x', [poly([[0, 0], [30000, 0], [30000, 20000], [0, 20000]]), poly([[14000, 9000], [16000, 9000], [16000, 11000], [14000, 11000]])]);
  for (const id of ids) ed.sel.add(id);
  H.autoClick = 'Çizime yerleştir';
  await ed.run('GESYERLES');
  const s = project.ext.pvlayout;
  assert.equal(s.layouts.length, 1);
  const L = s.layouts[0];
  assert.ok(L.placed && L.last.modules > 0, JSON.stringify(L.last));
  const ins = doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === 'INSERT' && e.name === ext.MOD_BLOCK);
  assert.equal(ins.length, L.last.modules);
  assert.ok(doc.blocks.has(ext.MOD_BLOCK));
  for (const n of Object.values(ext.LAYERS)) assert.ok(doc.layers.has(n), n);
  // ölçek: modül plan ölçüsü mm (kısa kenar 1134 mm, eğim 25° → 1722·cos25°)
  assert.ok(Math.abs(ins[0].xScale - 1134) < 1e-6);
  assert.ok(Math.abs(ins[0].yScale - 1722 * Math.cos(25 * Math.PI / 180)) < 1e-6);
  const fx = registry.xdataFields.find((f) => f.key === 'pvLayout'), fs = registry.xdataFields.find((f) => f.key === 'pvString');
  assert.equal(fx.get(ins[0]), L.id);
  assert.match(fs.get(ins[0]), /^E1\.M1\.S1$/);
  const back = {}; fx.set(back, L.id); fs.set(back, 'E1.M2.S3'); assert.deepEqual(back, { pvLayout: L.id, pvString: 'E1.M2.S3' });
  // engel içinde modül yok (engel 14–16 m × 9–11 m)
  for (const e of ins) { const p = e.insertionPoint; assert.ok(!(p.x > 13500 && p.x < 16500 && p.y > 8500 && p.y < 11500)); }
  // kablo hatları ve string etiketleri
  assert.ok(doc.order.some((id) => doc.items.get(id).e.layer === ext.LAYERS.cable));
  assert.ok(doc.order.some((id) => doc.items.get(id).e.type === 'TEXT' && doc.items.get(id).e.layer === ext.LAYERS.string));
});

test('yeniden yerleştirme önceki çıktıyı siler; geri alma eski hâle döner; metraj çizimdeki modülleri sayar', () => {
  const { doc } = setup({ unitMm: 1000 }); // metre çizim
  const L = ext.newLayout({ boundary: [[0, 0], [40, 0], [40, 25], [0, 25]], obstacles: [], paths: [] });
  L.strings = { source: 'manual', ns: 20, stringsPerMppt: 2, mppts: 2, nInv: 1 };
  const r1 = ext.placeLayout(doc, L, 1);
  assert.ok(r1.ok);
  const n1 = doc.items.size;
  L.prm.nCols = 6;
  const r2 = ext.placeLayout(doc, L, 1);
  assert.equal(r2.removed, n1);
  const ins = () => doc.order.filter((id) => doc.items.get(id).e.type === 'INSERT').length;
  assert.equal(ins(), L.last.modules);
  doc.undo();
  assert.equal(doc.items.size, n1);
  doc.redo();
  const b = ext.pvBoq(doc, [L]);
  const modRow = b.rows.find((r) => /^FV modülü/.test(r.item));
  assert.equal(modRow.qty, L.last.modules);
  assert.ok(b.rows.some((r) => /Montaj rayı/.test(r.item)));
  assert.ok(b.rows.some((r) => /ana hat/.test(r.item)));
  assert.deepEqual(b.skipBlocks, [ext.MOD_BLOCK]);
  // bir modül silinince adet çizimden, uyarı notu
  const one = doc.order.find((id) => doc.items.get(id).e.type === 'INSERT');
  doc.deleteIds('sil', [one]);
  const b2 = ext.pvBoq(doc, [L]);
  assert.equal(b2.rows.find((r) => /^FV modülü/.test(r.item)).qty, L.last.modules - 1);
  assert.ok(b2.notes.some((n) => /yeniden yerleştirin/.test(n)));
  assert.deepEqual(ext.pvBoq(new CadDocument(), [L]).rows, []);
});

test('STRING tasarımına bağlama: Pmax ve Ns/Np/MPPT düzeni tasarımdan; katalog ölçüsü verilirse modül ölçüsü', () => {
  const { project } = setup({ unitMm: 1000 });
  project.ext.pvstrings = { designs: [{ id: 'fv-1', name: 'A', module: { Pmax_W: 550 }, moduleLabel: 'Örnek 550', inverter: { nMppt: 3 }, config: { ns: 18, np: 2, mpptsUsed: 2, nInv: 2 } }] };
  const L = ext.newLayout({ boundary: [[0, 0], [10, 0], [10, 10], [0, 10]] });
  assert.equal(L.strings.source, 'design'); assert.equal(L.module.Pmax_W, 550);
  assert.deepEqual(ext.stringPlan(L), { ns: 18, stringsPerMppt: 2, mppts: 2, nInv: 2 });
  ext.linkDesign(L, project.ext.pvstrings.designs[0], { length: 2.278, width: 1.134 });
  assert.equal(L.module.length, 2.278); assert.equal(L.module.sample, false);
  project.ext.pvstrings.designs[0].config = { mppts: [{ ns: 18, np: 2 }, { ns: 16, np: 1 }], nInv: 1 };
  assert.deepEqual(ext.stringPlan(L), { config: { mppts: [{ ns: 18, np: 2 }, { ns: 16, np: 1 }], nInv: 1 } });
  L.strings.source = 'manual';
  assert.equal(ext.stringPlan(L).ns, L.strings.ns);
});

test('rapor bölümü yalnız işaretli ve yerleştirilmiş kayıtları yazar; sıra aralığı ve güneş pencereleri açılır', async () => {
  const { H, doc, ed } = setup({ unitMm: 1000 });
  const L = ext.newLayout({ boundary: [[0, 0], [30, 0], [30, 20], [0, 20]] });
  ext.placeLayout(doc, L, 1);
  const log = [];
  const D = { heading: (t) => log.push(['h', t]), kv: (p) => log.push(['kv', p]), para: (t) => log.push(['p', t]), table() {}, space() {} };
  ext.reportSection(D, { layouts: [L] });
  assert.equal(log.length, 0);
  L.report = true;
  ext.reportSection(D, { layouts: [L] });
  assert.match(log[0][1], /FV yerleşimi/);
  const kv = log.find((x) => x[0] === 'kv')[1];
  assert.ok(kv.some(([k, v]) => k === 'Sıra adımı' && /GCR/.test(v)));
  await ed.run('GESSIRA');
  assert.match(textOf({ kids: H.lastDlg.items }), /Sıra adımı d = /);
  await ed.run('GUNESKONUM');
  assert.match(textOf({ kids: H.lastDlg.items }), /Yükselti .* azimut/);
  const calc = registry.calcs.find((x) => x.key === 'pvlayout');
  assert.ok(textOf(calc.render()).includes('sıra adımı'));
});
