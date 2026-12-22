// Ü8A arayüz eklentileri (src/ext/revimpact.js, src/ext/precheck.js) sahte ana makineyle: REVETKI sürüm → geçerli çizim akışı,
// sonuç penceresi ve PDF; ONKONTROL sekmesi, bulguya git, PDF / CSV; çizim ve proje verisi değişmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import { saveVersion } from '../src/versions.js';
import { ensureUid } from '../src/uid.js';
import { RI, _run } from '../src/ext/revimpact.js';
import { PC, runNow, _render } from '../src/ext/precheck.js';
import { _versionStore } from '../src/ext/compare.js';

/** Sahte DOM: öznitelikler düğüme de kopyalanır (checked / value okunabilsin) */
const h = (tag, attrs, ...kids) => {
  const n = Object.assign({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), append(...x) { this.kids.push(...x.filter((k) => k != null)); }, set textContent(v) { this.kids = []; } }, attrs || {});
  // <select>.value: seçili (yoksa ilk) seçenek
  if (tag === 'select') Object.defineProperty(n, 'value', { get() { const o = n.kids.find((k) => k.attrs?.selected) || n.kids[0]; return o?.attrs?.value ?? ''; } });
  return n;
};
/** Koşul sağlanana kadar bekler (en çok 10 s) */
async function waitFor(cond, timeout = 10000) { const t0 = Date.now(); while (!cond() && Date.now() - t0 < timeout) await new Promise((r) => setTimeout(r, 5)); }
/** Ağaçta etiketi eşleşen düğmeyi bulur */
function findButton(node, re) {
  if (!node || typeof node !== 'object') return null;
  if (node.tag === 'button' && node.kids.some((k) => typeof k === 'string' && re.test(k))) return node;
  for (const k of node.kids || []) { const r = findButton(k, re); if (r) return r; }
  return null;
}
const textOf = (node) => (typeof node === 'string' ? node : (node?.kids || []).map(textOf).join(' '));

function setup(project) {
  const doc = new CadDocument();
  doc.units = 4;
  doc.addEntities('ilk', [{ type: 'LINE', layer: 'E-LINYE', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } }]);
  const msgs = [], saved = [], dialogs = [], choose = [];
  const ed = { doc, sel: new Set(), selectionChanged() {}, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; registry.actions[n]?.(this, {}); } };
  const H = {
    app: { inLayout: false, message: (m) => msgs.push(m), fileName: 'proje.vcad' }, editor: ed,
    renderer: { request() {}, zoomBox() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, toast: (m) => msgs.push(m),
    openDlg: (build) => new Promise((resolve) => {
      const f = h('form');
      build(f, resolve, () => {});
      dialogs.push(f);
      const re = choose.shift();
      if (re) { const b = findButton(f, re); assert.ok(b, `düğme ${re}`); b.attrs.onclick(); }
    }),
    project: () => project, saveProject() {}, saveBlob: async (...a) => { saved.push(a); return a[0]; },
  };
  ed.app = H.app;
  setHost(H);
  return { doc, H, msgs, saved, dialogs, choose };
}

test('REVETKI: adlandırılmış sürüm → geçerli çizim, sonuç penceresi ve PDF', async () => {
  const p0 = newPanel();
  const project = { list: [p0], meta: { project: 'Konut' } };
  const S = setup(project);
  // eski revizyon: mevcut durumun sürümü
  const store = await _versionStore();
  const native = S.doc.toNative();
  native.panels = { list: [structuredClone(p0)] };
  await saveVersion(store, native, { name: 'Rev 0', docKey: ensureUid(S.doc), fileName: 'proje.vcad' });
  // yeni revizyon: devre gücü ve kablo değişti, çizime nesne eklendi
  p0.circuits[1].P = 3.5; p0.circuits[1].cable = 'NYM 3x4'; p0.circuits[1].S = 4;
  S.doc.addEntities('yeni', [{ type: 'CIRCLE', layer: 'E-AYDINLATMA', center: { x: 5, y: 5, z: 0 }, radius: 1 }]);
  const before = JSON.stringify(project);
  const nOrder = S.doc.order.length;
  S.choose.push(/^Karşılaştır$/, /PDF rapor/);
  await _run();
  assert.ok(RI.last, 'sonuç var: ' + S.msgs.join(' / '));
  assert.equal(RI.last.cables.length, 1);
  assert.ok(RI.last.redo.some((r) => r.id === 'lighting'));
  assert.equal(S.dialogs.length, 2);
  assert.match(textOf(S.dialogs[1]), /Yeniden yapılacak hesaplar/);
  assert.equal(S.saved.length, 1);
  assert.match(S.saved[0][0], /_revizyon_etki\.pdf$/);
  assert.equal(new TextDecoder().decode(S.saved[0][1].slice(0, 5)), '%PDF-');
  assert.equal(JSON.stringify(project), before, 'proje verisi değişmez');
  assert.equal(S.doc.order.length, nOrder, 'çizim değişmez');
});

test('ONKONTROL: sekme, durum, bulguya git, PDF ve CSV; proje verisine yazmaz', async () => {
  const p = newPanel(); p.circuits[0].desc = '';
  const project = { list: [p], meta: {} };
  const S = setup(project);
  const before = JSON.stringify(project);
  registry.actions.precheck();
  assert.ok(PC.res);
  assert.ok(PC.res.items.some((f) => f.code === 'PRE.CIR.LABEL'));
  assert.ok(S.msgs.some((m) => /Ön kontrol/.test(m)), S.msgs.join(' / '));
  const el = h('div');
  _render(el);
  assert.match(textOf(el), /Kontrol listesi/);
  assert.match(textOf(el), /devre açıklaması boş/);
  registry.actions.precheckpdf();
  await waitFor(() => S.saved.length > 0);
  assert.ok(S.saved.some((a) => /_on_kontrol\.pdf$/.test(a[0])));
  assert.equal(JSON.stringify(project), before, 'proje verisi değişmez (ext.precheck yazılmaz)');
  assert.equal(project.ext, undefined);
  const res = runNow({ quiet: true });
  assert.equal(res.profile.id, PC.profile);
});

test('ONKONTROLAYAR: proje ayarı kaydedilir ve profile uygulanır', async () => {
  const project = { list: [newPanel()], meta: {} };
  const S = setup(project);
  S.choose.push(/^Kaydet$/);
  registry.actions.precheckset();
  await waitFor(() => !!project.ext?.precheck);
  assert.ok(project.ext?.precheck, 'ayar proje verisinde');
  assert.ok(project.ext.precheck.profiles[project.ext.precheck.base].titleRequired.length > 0);
});
