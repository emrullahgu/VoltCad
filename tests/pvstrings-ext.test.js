// FV string eklentisi (src/ext/pvstrings.js): sahte ana makineyle komutlar, tasarım kalıcılığı (proje ext verisi),
// katalog bağlantısı (proje katmanına gömme), PAN/OND içe aktarma penceresi, STRING penceresi, rapor bölümü
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { examplePanel } from '../src/panel.js';
import { memoryLibrary } from '../src/catalog.js';
import { getPack } from '../src/rules.js';
import { S as CAT, loadGeneric, initLibrary } from '../src/ext/catalog.js';
import {
  pvStore, pvRecords, newDesign, currentDesign, assignRecord, applyOption, designResult, importPanOndFile, reportSection,
} from '../src/ext/pvstrings.js';
import { PAN_TEXT, OND_TEXT } from './pvstrings-fixtures.js';

const GEN = Object.fromEntries(fs.readdirSync('data/catalog/generic').map((f) => [f, JSON.parse(fs.readFileSync(`data/catalog/generic/${f}`, 'utf8'))]));
const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
function find(n, pred) {
  if (!n || typeof n !== 'object') return null;
  if (pred(n)) return n;
  for (const k of n.kids || n.items || []) { const r = find(k, pred); if (r) return r; }
  return null;
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));

async function setup() {
  const doc = new CadDocument();
  const project = { list: [examplePanel()], cur: 0, source: { SkQ: '', Sr: '', uk: '', Pk: '', Ur: 400, c: 1.1 } };
  const toasts = [];
  let saves = 0;
  const ed = { doc, sel: new Set(), app: { message() {} }, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, {}); } };
  const H = {
    app: ed.app, editor: ed, renderer: { request() {} }, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, $: () => null,
    toast: (m, bad) => toasts.push([m, !!bad]), fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), saveBlob() {},
    project: () => project, saveProject: () => { saves++; }, autoClick: null,
    openDlg: (build) => new Promise((resolve) => {
      const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } };
      build(f, resolve, () => {});
      H.lastDlg = f;
      if (H.autoClick) { const b = find({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === H.autoClick); if (b) { b.attrs.onclick(); return; } }
      resolve(null);
    }),
  };
  for (const l of ['project', 'user', 'generic']) CAT.store.layers[l].clear();
  CAT.pdRef = null;
  setHost(H);
  await loadGeneric(GEN);
  await initLibrary(memoryLibrary());
  return { H, project, toasts, saves: () => saves };
}

test('komutlar, menü, hesap sekmesi, dosya içe aktarıcıları, rapor bölümü ve kural paketi kayıtlı', () => {
  for (const c of ['STRING', 'FVSTRING', 'DIZIBOYUT', 'GESDIZI', 'PVIMPORT', 'PANOND', 'FVKATALOGAL']) assert.ok(registry.commands[c], c);
  for (const a of ['pvstring', 'pvimport']) assert.ok(registry.actions[a], a);
  assert.ok(registry.calcs.some((c) => c.key === 'pvstrings'));
  assert.ok(registry.fileImporters.pan && registry.fileImporters.ond);
  assert.ok(registry.reportSections.includes(reportSection));
  assert.ok(registry.menu.some((m) => m.kbd === 'STRING'));
  assert.ok(getPack('pv')?.builtin);
});

test('yeni tasarım: katalogdaki örnek kayıtlar, önerilen düzen, proje verisine yazılır ve kayıtlar projeye gömülür', async () => {
  const { project } = await setup();
  assert.equal(pvRecords('PV_MODULE').length, 2);
  assert.equal(pvRecords('PV_INVERTER').length, 2);
  const d = newDesign('Çatı A');
  assert.equal(d.moduleId, 'gen-pv-mod-ornek-550');
  assert.equal(d.inverterId, 'gen-pv-inv-ornek-10k');
  assert.ok(d.config.ns > 0 && d.config.np > 0);
  assert.equal(project.ext.pvstrings.designs[0], d);
  assert.equal(currentDesign(), d);
  // gömülü kayıtlar proje kataloğunda (.vcad kendi başına yeterli)
  const ids = project.ext.catalog.items.map((r) => r.id).sort();
  assert.deepEqual(ids, ['gen-pv-inv-ornek-10k', 'gen-pv-mod-ornek-550']);
  const r = designResult(d);
  assert.equal(r.ok, true, JSON.stringify(r.checks.filter((c) => c.ok === false)));
  // 550 Wp örnek modül + 10 kW: Voc(−10 °C) = 49,8 · (1 + 0,0028 · 35) = 54,68 V → N_maks = floor(1100 / 54,68) = 20
  assert.equal(r.limits.nMaxV, 20);
  // öneri uygulama
  applyOption(d, { ns: 12, np: 1, mpptsUsed: 2 });
  assert.deepEqual([d.config.ns, d.config.np, d.config.mpptsUsed], [12, 1, 2]);
  assert.equal(designResult(d).totals.modules, 24);
});

test('PAN / OND içe aktarma penceresi: kullanıcı kütüphanesine ekler; tasarıma atanır', async () => {
  const { H } = await setup();
  H.autoClick = 'Kataloğa ekle';
  const rm = await importPanOndFile('OG-400M.PAN', new TextEncoder().encode(PAN_TEXT));
  assert.equal(rm.record.kind, 'PV_MODULE');
  assert.ok(CAT.store.layers.user.has(rm.record.id));
  const ri = await importPanOndFile('OE-20K.OND', OND_TEXT, { layer: 'project' });
  assert.ok(CAT.store.layers.project.has(ri.record.id));
  H.autoClick = null;
  // dosya açma (Aç / sürükle-bırak) yolu
  const p = registry.fileImporters.pan('x.pan', new TextEncoder().encode('bozuk'));
  await p;
  assert.ok(find({ kids: H.lastDlg.items }, (n) => n.attrs?.class === 'bad'));
  const d = currentDesign();
  assignRecord(d, CAT.store.get(rm.record.id));
  assignRecord(d, CAT.store.get(ri.record.id));
  d.site = { Tmin: -15, TambMax: 40 };
  d.config = { ns: 20, np: 2, nInv: 1 };
  const r = designResult(d);
  assert.equal(r.limits.nMaxV, 20);
  assert.equal(r.ok, true);
  assert.throws(() => assignRecord(d, { kind: 'MCB' }), /FV kaydı değil/);
});

test('STRING penceresi ve Hesap sekmesi kurulur; sonuç ve öneri tablosu gösterilir', async () => {
  const { H } = await setup();
  await H.editor.run('STRING');
  const root = { kids: H.lastDlg.items };
  assert.ok(find(root, (n) => n.attrs?.['data-pv'] === 'result'));
  assert.ok(find(root, (n) => n.attrs?.['data-pv'] === 'options-table'));
  assert.match(textOf(find(root, (n) => n.attrs?.['data-pv'] === 'result')), /Ns aralığı/);
  // Ns alanı değişince sonuç yenilenir
  const ns = find(root, (n) => n.tag === 'input' && n.attrs['data-k'] === 'ns');
  ns.attrs.oninput({ target: { value: '40' } });
  assert.match(textOf(find(root, (n) => n.attrs?.['data-pv'] === 'result')), /UYGUN DEĞİL/);
  const el = registry.calcs.find((c) => c.key === 'pvstrings').render();
  assert.ok(find(el, (n) => n.attrs?.['data-pv'] === 'result'));
  assert.ok(pvStore().designs.length >= 1);
});

test('rapor bölümü: yalnız "rapora ekle" işaretli tasarımlar; hata sonuç listesine düşer', async () => {
  await setup();
  const d = newDesign('Rapor');
  d.report = true;
  d.config = { ns: 30, np: 1 };
  const calls = [];
  const D = { heading: (...a) => calls.push(['h', ...a]), kv: (...a) => calls.push(['kv', ...a]), table: (...a) => calls.push(['t', ...a]), para: (...a) => calls.push(['p', ...a]) };
  const issues = [];
  reportSection(D, { designs: [d, { ...d, id: 'x', report: false }], issues });
  assert.equal(calls.filter((c) => c[0] === 'h').length, 1);
  assert.match(calls[0][1], /FV string boyutlandırma — Rapor/);
  const t = calls.find((c) => c[0] === 't');
  assert.ok(t[2].some((row) => row.cells[0] === 'PV.VOC.INV' && row.cells[2] === 'UYGUN DEĞİL'));
  assert.ok(issues.some((s) => /Voc,maks/.test(s)));
});
