// ETKI / SALTERIAC eklentisi (src/ext/impact.js): sahte ana makineyle komut akışı, kaplama, diyaloglar
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { S } from '../src/ext/impact.js';
import { nodeOfEntity } from '../src/netgraph.js';
import { fixture } from './netgraph-fixtures.js';

function setup() {
  const fx = fixture();
  const { doc } = fx;
  const msgs = [], dialogs = [], saved = [];
  const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat() });
  let requests = 0;
  const ed = {
    doc, sel: new Set(), tool: null, selectionChanged() {}, setPrompt() {},
    finishTool() { this.tool = null; }, tol: (px) => px,
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; if (registry.tools[n]) this.tool = registry.tools[n](this); else registry.actions[n]?.(this, {}); },
    hitCandidates(x, y) { const out = []; for (const [id, it] of doc.items) { const p = it.e.insertionPoint; if (p && Math.hypot(p.x - x, p.y - y) < 1) out.push({ id }); } return out; },
  };
  const H = {
    app: { inLayout: false, message: (m) => msgs.push(m) }, editor: ed, renderer: { request() { requests++; }, overlay: null, zoomBox() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast: (m) => msgs.push(m),
    openDlg: (build) => new Promise((resolve) => { const f = { items: [], append(...x) { this.items.push(...x); } }; build(f, resolve, () => {}); dialogs.push(f); resolve(null); }),
    project: () => fx.project, saveProject() {}, saveBlob: (...a) => saved.push(a), fmt: String,
  };
  ed.app = H.app;
  S.G = null; S.open.clear(); S.target = null; S.rep = null; S.sim = null; S.stale = true;
  setHost(H);
  return { ...fx, ed, H, msgs, dialogs, saved, requests: () => requests };
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const text = (node) => (node == null ? '' : typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : (node.kids || []).map(text).join(''));

test('komut adları ve menü kayıtları', () => {
  for (const c of ['ETKI', 'ETKİ', 'IMPACT', 'SALTERIAC', 'BREAKEROPEN', 'SALTERKAPAT', 'ETKILISTE', 'ETKIKAPAT', 'NETDENETIM', 'NETCHECK']) assert.ok(registry.commands[c], c);
  assert.equal(registry.commands.SALTERIAC, 'breakeropen');
  assert.ok(registry.tools.breakeropen && registry.tools.impactpick);
  assert.ok(registry.menu.some((m) => /ETKI/.test(m.label)));
});

test('SALTERIAC: ad yazarak ve tıklayarak aç / kapat; simülasyon özeti', () => {
  const { ed, msgs, id } = setup();
  ed.run('SALTERIAC');
  const t = ed.tool;
  assert.ok(t && /ŞALTERİ AÇ/.test(t.prompt));
  assert.equal(t.onValue('TP-1/1'), true);
  assert.ok(S.open.has('B:TP-1/1'));
  assert.match(msgs.at(-1), /AÇILDI.*3 yük sembolü, 1 devre, 0,3 kW/);
  // spota tıklamak aynı devre şalterini kapatır
  t.onPoint([2000, 0]);
  assert.ok(!S.open.has('B:TP-1/1'));
  // panoya tıklama: ana şalter
  t.onPoint([0, 5000]);
  assert.ok(S.open.has('M:TP-2'));
  assert.ok(S.sim.deenergized.loads.some((l) => l.key === nodeOfEntity(S.G, id.t9)));
  assert.equal(t.onValue('K'), true);
  assert.equal(S.open.size, 0);
  assert.equal(t.onValue('YOK/99'), true);
  assert.match(msgs.at(-1), /bulunamadı/);
  t.onPoint([123456, 0]);
  assert.match(msgs.at(-1), /grafiğinde nesne yok/);
});

test('ETKI: seçili nesneden doğrudan etki diyaloğu, CSV ve şalteri aç düğmesi', async () => {
  const { ed, id, dialogs, saved, msgs } = setup();
  ed.sel = new Set([id.pTP2]);
  ed.run('ETKI');
  await flush(); await flush();
  assert.equal(S.target, 'P:TP-2');
  assert.ok(S.rep && Math.abs(S.rep.affected.kW - 1.0) < 1e-9, String(S.rep?.affected.kW)); // TP-2/1 0,5 + TP-2/9 0,5
  const dlg = dialogs.at(-1);
  const all = text(dlg.items);
  assert.match(all, /Etki analizi — TP-2/);
  assert.match(all, /TP-2 ana şalter/);
  assert.ok(msgs.some((m) => /ETKI TP-2: 4 yük sembolü, 2 devre, 1 kW/.test(m)), msgs.join(' | '));
  // düğmeler: CSV ve şalteri aç
  const buttons = [];
  const walk = (n) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach(walk); if (n.tag === 'button') buttons.push(n); (n.kids || []).forEach(walk); };
  walk(dlg.items);
  buttons.find((b) => text(b) === 'CSV').attrs.onclick();
  assert.match(saved.at(-1)[0], /_etki\.csv$/);
  assert.ok(saved.at(-1)[1].includes('"TP-2";"9"'));
  buttons.find((b) => text(b) === 'Şalteri aç').attrs.onclick();
  assert.ok(S.open.has('M:TP-2'));
});

test('ETKI aracı: Liste, Bulgular, Temizle; kaplama çizimi', async () => {
  const { ed, dialogs, H } = setup();
  ed.run('ETKI');
  const t = ed.tool;
  t.onValue('TP-1/2');
  await flush(); await flush();
  assert.equal(S.target, 'C:TP-1/2');
  // kaplama (Path2D sahte)
  const strokes = [];
  globalThis.Path2D = class { moveTo() {} lineTo() {} };
  const ctx = { save() {}, restore() {}, stroke: (p) => strokes.push(p), setLineDash() {}, beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, fillText() {}, set strokeStyle(v) {}, set lineWidth(v) {}, set lineJoin(v) {}, set fillStyle(v) {}, set font(v) {} };
  // kaplama setHost sırasında registerInit ile kuruldu
  const r = { toScreen: (x, y) => [x, y] };
  H.renderer.overlay?.(ctx, r);
  assert.ok(strokes.length >= 1);
  ed.run('ETKI');
  ed.tool.onValue('L');
  await flush(); await flush();
  assert.match(text(dialogs.at(-1).items), /Şalter ağacı/);
  ed.run('ETKI');
  ed.tool.onValue('B');
  await flush(); await flush();
  assert.match(text(dialogs.at(-1).items), /Bağlantı denetimi — \d+ hata/);
  assert.match(text(dialogs.at(-1).items), /döngü/);
  ed.run('ETKI');
  ed.tool.onValue('T');
  assert.equal(S.target, null);
  delete globalThis.Path2D;
});
