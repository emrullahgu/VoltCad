// ARIZASIM eklentisi (src/ext/faultsim.js): sahte ana makineyle komut akışı, ETKI kaplamasının yeniden kullanımı, tarama,
// ayarların proje verisinde saklanması ve kural paketi sağlayıcısı. Fikstür KURGUSALDIR (tests/netgraph-fixtures.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { FS, settings, rulePackSource, nodeFromGraphKey, resolveFaultNode, animate } from '../src/ext/faultsim.js';
import { S } from '../src/ext/impact.js';
import { buildNetGraph, impact } from '../src/netgraph.js';
import { buildNetModel } from '../src/net/model.js';
import { getPack } from '../src/rules.js';
import { fixture } from './netgraph-fixtures.js';

function setup() {
  const fx = fixture();
  const { doc } = fx;
  const msgs = [], dialogs = [], saved = [];
  let saves = 0;
  const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat() });
  const ed = {
    doc, sel: new Set(), tool: null, selectionChanged() {}, setPrompt() {},
    finishTool() { this.tool = null; }, tol: (px) => px,
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; if (registry.tools[n]) this.tool = registry.tools[n](this); else registry.actions[n]?.(this, {}); },
    hitCandidates(x, y) { const out = []; for (const [id, it] of doc.items) { const p = it.e.insertionPoint; if (p && Math.hypot(p.x - x, p.y - y) < 1) out.push({ id }); } return out; },
  };
  const H = {
    app: { inLayout: false, message: (m) => msgs.push(m) }, editor: ed, renderer: { request() {}, overlay: null, zoomBox() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast: (m) => msgs.push(m),
    openDlg: (build) => new Promise((resolve) => { const f = { items: [], append(...x) { this.items.push(...x); } }; build(f, resolve, () => {}); dialogs.push(f); resolve(null); }),
    project: () => fx.project, saveProject() { saves++; }, saveBlob: (...a) => saved.push(a), fmt: String,
  };
  ed.app = H.app;
  S.G = null; S.open.clear(); S.target = null; S.rep = null; S.sim = null; S.stale = true;
  FS.last = null; FS.node = null; FS.scan = null; FS.scanSig = null; FS.I = null; FS.modeId = null; FS.caseIdx = 0;
  delete fx.project.ext;
  setHost(H);
  return { ...fx, ed, H, msgs, dialogs, saved, saves: () => saves };
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const text = (node) => (node == null ? '' : typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : (node.kids || []).map(text).join(''));

test('komut adları, menü ve kural paketi kayıtları', () => {
  for (const c of ['ARIZASIM', 'ARIZASİM', 'FAULTSIM', 'ARIZATARA', 'FAULTSCAN', 'ARIZATARACSV', 'FAULTSCANCSV', 'ARIZAKAPAT', 'FAULTCLEAR']) assert.ok(registry.commands[c], c);
  assert.equal(registry.commands.ARIZASIM, 'faultsim');
  assert.ok(registry.tools.faultsimpick);
  assert.ok(registry.menu.some((m) => /ARIZASIM/.test(m.label)));
  assert.ok(getPack('faultsim'), 'faultsim kural paketi kayıtlı değil');
});

test('düğüm eşleme: netgraph şalter / sembol anahtarı → ağ modeli bara / devre ucu', () => {
  const fx = fixture();
  const G = buildNetGraph(fx.doc, fx.project);
  const M = buildNetModel({ project: fx.project, graph: G });
  assert.equal(nodeFromGraphKey(G, M, 'B:TP-1/1'), 'C:TP-1/1');
  assert.equal(nodeFromGraphKey(G, M, 'M:TP-2'), 'P:TP-2');
  assert.equal(nodeFromGraphKey(G, M, 'B:TP-1/→TP-2'), 'P:TP-2');
  const loadKey = [...G.nodes.values()].find((n) => n.kind === 'load' && n.pano === 'TP-1' && n.devre === '1')?.key;
  assert.equal(nodeFromGraphKey(G, M, loadKey), 'C:TP-1/1');
  assert.equal(nodeFromGraphKey(G, M, 'SRC'), null);
  assert.equal(resolveFaultNode(G, M, 'TP-1/2'), 'C:TP-1/2');
  assert.equal(resolveFaultNode(G, M, 'tp-1'), 'P:TP-1');
  assert.equal(resolveFaultNode(G, M, 'YOK/9'), null);
});

test('ARIZASIM: ad yazarak arıza; sonuç penceresi, ETKI kaplaması, ayarlar projeye yazılır', async () => {
  const { ed, msgs, dialogs, project, saves } = setup();
  ed.run('ARIZASIM');
  const t = ed.tool;
  assert.ok(t && /ARIZASIM/.test(t.prompt));
  assert.equal(t.onValue('TP-1/1'), true);
  assert.equal(ed.tool, null);
  assert.equal(FS.node, 'C:TP-1/1');
  assert.ok(FS.last.R.cases.length >= 1);
  assert.match(msgs.find((m) => /^ARIZASIM/.test(m)) || '', /TP-1\/1/);
  await flush(); await flush(); await flush();
  // kaplama: ETKI "şalteri aç" kaplaması, açan şalterle
  const c = FS.last.R.cases.find((x) => x.first);
  assert.ok(c, 'açan cihaz yok');
  for (const k of c.trips) assert.ok(S.open.has(k), k);
  assert.ok(S.sim);
  // enerjisiz liste ETKI ile aynı (açan tek şalter)
  if (c.trips.length === 1) assert.deepEqual(c.deenergized.loads.sort(), impact(S.G, c.trips[0]).affected.circuits.map((x) => x.key).sort());
  assert.ok(dialogs.length >= 1);
  assert.match(text(dialogs.at(-1).items), /Arıza simülasyonu — TP-1\/1/);
  assert.match(text(dialogs.at(-1).items), /Zaman çizelgesi/);
  // ilk çalıştırma ayarları proje verisine yazar (kural paketi etkin)
  assert.ok(project.ext?.faultsim);
  assert.deepEqual(settings().cases, ['Ik3max', 'Ik1min']);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(saves() >= 1);
});

test('ARIZASIM: tıklama, bulunamayan ad, Tara (T) ve Kapat (K) seçenekleri', async () => {
  const { ed, msgs, dialogs } = setup();
  ed.run('ARIZASIM');
  let t = ed.tool;
  assert.equal(t.onValue('YOK/99'), true);
  assert.match(msgs.at(-1), /bulunamadı/);
  t.onPoint([2000, 0]); // TP-1/1 spotu
  assert.equal(FS.node, 'C:TP-1/1');
  ed.run('ARIZASIM');
  t = ed.tool;
  const n0 = dialogs.length;
  assert.equal(t.onValue('T'), true);
  await flush(); await flush();
  assert.ok(dialogs.length > n0);
  assert.match(text(dialogs.at(-1).items), /Arıza \/ seçicilik taraması/);
  assert.ok(FS.scan && FS.scan.counts.nodes > 0);
  ed.run('ARIZASIM');
  assert.equal(ed.tool.onValue('K'), true);
  await flush(); await flush();
  assert.equal(S.open.size, 0);
  assert.equal(S.sim, null);
});

test('seçili nesneyle doğrudan çalışma ve canlandırma', async () => {
  const { ed, id, msgs } = setup();
  ed.sel.add(id.s1);
  ed.run('ARIZASIM');
  assert.equal(FS.node, 'C:TP-1/1');
  const c = FS.last.R.cases.find((x) => x.timeline.length);
  animate(c, { step: 1 });
  for (let i = 0; i < 200 && FS.anim; i++) await new Promise((r) => setTimeout(r, 10)); // canlandırma bitene dek
  assert.ok(msgs.some((m) => /^t = /.test(m)));
  assert.ok(msgs.some((m) => /Canlandırma bitti/.test(m)));
});

test('kural paketi sağlayıcısı: çalışma kurulmadan null, kurulunca tarama; kural kapatılabilir', () => {
  const { project } = setup();
  assert.equal(rulePackSource(), null);
  project.ext = { faultsim: { cases: ['Ik1min'] } };
  const S1 = rulePackSource();
  assert.ok(S1 && Array.isArray(S1.findings));
  assert.ok(S1.counts.nodes > 0);
  project.ext.faultsim.rule = false;
  assert.equal(rulePackSource(), null);
});

test('tek fazlı devrede pencere olanaksız "Ik3" ile değil, kaplamadaki durumla açılır', async () => {
  const { ed, dialogs, project } = setup();
  const c1 = project.list.find((p) => p.name === 'TP-1').circuits.find((c) => String(c.no) === '1');
  c1.phase = 'L1';
  ed.run('ARIZASIM'); ed.tool.onValue('TP-1/1');
  await flush(); await flush(); await flush();
  const R = FS.last.R, c = R.cases[FS.caseIdx];
  assert.ok(!R.cases[0].first, 'ön koşul: ilk durum (üç fazlı) bu devrede olamaz');
  assert.ok(c.first, `${c.label} açıldı`);
  assert.doesNotMatch(text(dialogs.at(-1).items), /Akım yok:/);
});

test('akımı olup hiçbir cihazı açtırmayan durum gizlenmez; önceki noktanın kaplaması kalmaz', async () => {
  const { ed, project } = setup();
  ed.run('ARIZASIM'); ed.tool.onValue('TP-1/1');
  await flush(); await flush(); await flush();
  assert.ok(FS.overlayKeys.length, 'ön koşul: ilk koşuda açan cihaz var');
  assert.ok(FS.last.R.cases.length > 1);
  for (const p of project.list) { p.mainIn = 63000; for (const c of p.circuits) c.In = 63000; } // bu akımlarda hiçbir cihaz açmaz
  FS.caseIdx = 1;
  ed.run('ARIZASIM'); ed.tool.onValue('TP-1/1');
  await flush(); await flush(); await flush();
  assert.ok(FS.last.R.cases[1].I && !FS.last.R.cases[1].first);
  assert.equal(FS.caseIdx, 1, 'seçili durum değişmez');
  assert.deepEqual(FS.overlayKeys, []);
});
