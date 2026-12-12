// IFC4 dışa aktarma eklentisi (src/ext/ifcout.js): komutlar, ayar diyaloğu ve .vcad belge verisi, IFCVER akışı (kaydet +
// ifcin yükleyicisiyle yeniden açma denetimi), içe aktarılmış IFC modeline hizalama, katkı kancası, IFCIDS akışı. Sahte ana makine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registry, setHost, registerIfcExportContributor, ifcExportContributions } from '../src/ext-api.js';
import { fixtureDoc, fixtureProject } from './ifcout-fixture.js';
import { createIfcClient } from '../src/ifc/loader.js';
import { sampleIfc } from '../src/ifc/sample.js';
import { loadIfc, _internal as IFCIN } from '../src/ext/ifc.js';
import { buildIfc, runExport, runIds, reopenCheck, ifcoutSettings, storeSettings, exportDialog, DEFAULTS } from '../src/ext/ifcout.js';
import { verifyExport } from '../src/ifc/export.js';

const SAMPLE_IDS = readFileSync(new URL('../tools/validate/ids/ornek-elektrik.ids', import.meta.url), 'utf8');

function node(tag, attrs, ...kids) {
  return { tag, attrs: attrs || {}, style: {}, value: attrs?.value ?? '', checked: !!attrs?.checked, disabled: !!attrs?.disabled, kids: kids.flat().filter((k) => k != null),
    replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } };
}
function findAll(n, pred, out = []) {
  if (!n || typeof n !== 'object') return out;
  if (pred(n)) out.push(n);
  for (const k of n.kids || n.items || []) findAll(k, pred, out);
  return out;
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));

function setup(doc = fixtureDoc()) {
  const msgs = [], saved = [];
  const project = fixtureProject();
  const app = { message: (m, bad) => msgs.push([m, !!bad]) };
  const ed = { doc, sel: new Set(), app, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, app); } };
  const H = {
    app, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, toast: () => {}, clicks: [],
    project: () => project, saveProject: () => {}, unitMm: () => 1, renderLayers: () => {},
    saveBlob: async (name, blob, mime, filters) => { saved.push({ name, text: await blob.text(), mime, filters }); return name; },
    openDlg: (build) => new Promise((resolve) => {
      const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } };
      let done = false;
      build(f, (v) => { if (!done) { done = true; resolve(v); } }, () => {});
      const c = H.clicks.shift();
      if (typeof c === 'function') c(f);
      if (!done) { done = true; resolve(null); }
    }),
  };
  setHost(H);
  IFCIN.setClient(createIfcClient({ worker: false }));
  return { doc, H, msgs, saved, project };
}
const click = (label) => (f) => { const b = findAll(f, (n) => n.tag === 'button' && textOf(n).includes(label))[0]; assert.ok(b, `düğme: ${label}`); b.attrs.onclick(); };

test('komutlar, menü / dışa aktarma öğeleri ve .vcad belge verisi kayıtlı', () => {
  for (const c of ['IFCVER', 'IFCEXPORT', 'IFCDISAKTAR', 'IFCDIŞAKTAR', 'IFCIDS', 'IDSDENETLE', 'IDSCHECK']) assert.ok(registry.commands[c], c);
  assert.equal(registry.commands.IFCVER, 'ifcExport');
  assert.ok(registry.actions.ifcExport && registry.actions.ifcIds);
  assert.ok(registry.exportItems.some((i) => i.kbd === 'IFCVER'));
  assert.ok(registry.menu.some((i) => i.kbd === 'IFCIDS'));
  const hook = registry.nativeHooks.find((h) => h.key === 'ifcout');
  assert.ok(hook);
  const doc = {};
  assert.equal(hook.save(doc), undefined, 'ayar yoksa yazılmaz');
  storeSettings(doc, { storey: { name: 'Zemin', elevation: '3,2' }, heights: { outlet: 'x', switch: 1.2 }, cableBody: 'bozuk', customPset: 'Ö z!', blockMap: 'A = IfcOutlet' });
  const saved = hook.save(doc);
  assert.equal(saved.v, 1);
  const d2 = {};
  hook.load(d2, JSON.parse(JSON.stringify(saved)));
  const S = ifcoutSettings(d2);
  assert.equal(S.storey.name, 'Zemin');
  assert.equal(S.storey.elevation, 3.2);
  assert.equal(S.heights.outlet, DEFAULTS.heights.outlet, 'geçersiz sayı → varsayılan');
  assert.equal(S.heights.switch, 1.2);
  assert.equal(S.cableBody, 'mesh');
  assert.equal(S.customPset, 'z', 'geçersiz karakterler atılır');
  assert.equal(S.blockMap, 'A = IfcOutlet');
  hook.load(d2, undefined);
  assert.equal(d2._ifcout, undefined);
});

test('IFCVER: diyalog → dosya kaydedilir, ifcin yükleyicisiyle yeniden açılır, sayımlar eşit; ayarlar belgeye yazılır', async () => {
  const { doc, H, msgs, saved } = setup();
  H.clicks.push((f) => {
    const inputs = findAll(f, (n) => n.tag === 'input');
    inputs[0].value = 'Zemin Kat'; inputs[1].value = '0,5';
    click('Dışa aktar')(f);
  });
  const built = await runExport({ H });
  assert.ok(built, msgs.map((m) => m[0]).join('\n'));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name.endsWith('.ifc'), true);
  assert.match(saved[0].text, /^ISO-10303-21;/);
  assert.match(saved[0].text, /FILE_SCHEMA\(\('IFC4'\)\);/);
  assert.equal(doc._ifcout.storey.name, 'Zemin Kat');
  assert.equal(doc._ifcout.storey.elevation, 0.5);
  assert.ok(built.check.ok, JSON.stringify(built.check));
  assert.equal(built.check.loader.elements, built.check.loader.expectedElements);
  assert.equal(built.check.loader.spaces, 2);
  assert.equal(built.check.webifc, null, 'web-ifc yok: atlanır');
  const last = msgs[msgs.length - 1];
  assert.equal(last[1], false, last[0]);
  assert.match(last[0], /yeniden açma: sayımlar eşit/);
  assert.match(last[0], /ifcin: \d+\/\d+ eleman, 2\/2 mahal/);
  // iptal: hiçbir şey yazılmaz
  H.clicks.push(click('İptal'));
  assert.equal(await runExport({ H }), null);
  assert.equal(saved.length, 1);
});

test('aynı çizim → aynı GUID (iki dışa aktarma), farklı kat kotu GUID\'leri değiştirmez', () => {
  const { doc, H } = setup();
  const a = buildIfc({ H, time: 0 });
  storeSettings(doc, { ...ifcoutSettings(doc), storey: { name: 'Başka', elevation: 7 } });
  const b = buildIfc({ H, time: 0 });
  assert.deepEqual([...a.res.guids], [...b.res.guids]);
  assert.notEqual(a.text, b.text);
  assert.ok(verifyExport(b.text, b.expected).ok);
});

test('içe aktarılmış IFC modeline hizalama: kat adı / kotu modelden, koordinatlar yerleşimin tersiyle', async () => {
  const { doc, H } = setup();
  const m = await loadIfc('mimari.ifc', new TextEncoder().encode(sampleIfc().text), { H });
  m.place = { k: 1000, ox: 1000, oy: 0 };
  const st = m.summary.storeys[1];
  storeSettings(doc, { ...ifcoutSettings(doc), align: m.id, alignStorey: st.gid });
  const b = buildIfc({ H, time: 0 });
  assert.equal(b.storey.name, st.name);
  assert.equal(b.storey.elevation, st.elevation);
  const lum = b.model.items.find((i) => i.cls === 'IfcLightFixture');
  assert.deepEqual(lum.at.slice(0, 2), [0, 1], 'x = (1000 − 1000) / 1000');
  // diyalog hizalama seçeneklerini listeler
  H.clicks.push((f) => { const sel = findAll(f, (n) => n.tag === 'select'); assert.ok(sel.some((s) => textOf(s).includes('mimari.ifc'))); click('İptal')(f); });
  assert.equal(await exportDialog(H), null);
});

test('registerIfcExportContributor: başka birimin öğesi dışa aktarılır (kalıcı anahtar → kalıcı GUID)', () => {
  const { H } = setup();
  const off = registerIfcExportContributor(() => [{ key: 'katki-1', cls: 'IfcJunctionBox', pre: 'POWER', name: 'Ek kutusu', at: [1, 1, 2.9], rot: 0, body: { kind: 'box', dx: 0.1, dy: 0.1, dz: 0.05, z0: -0.05 }, p: { reference: 'EK' } }, null, { key: 'x' }]);
  try {
    assert.equal(ifcExportContributions().length, 1);
    const b = buildIfc({ H, time: 0 });
    const p = b.res.products.find((x) => x.key === 'katki-1');
    assert.ok(p);
    assert.equal(b.expected.IFCJUNCTIONBOX, 1);
    assert.equal(buildIfc({ H, time: 5 }).res.guids.get('katki-1'), p.guid);
    // çakışan anahtar atlanır (GUID çakışması yerine uyarı)
    const lumKey = b.model.items.find((i) => i.cls === 'IfcLightFixture').key;
    const off2 = registerIfcExportContributor(() => [{ key: lumKey, cls: 'IfcSensor', pre: 'SMOKESENSOR', name: 'çakışan', at: [0, 0, 0], body: null, p: {} }]);
    try { const b2 = buildIfc({ H, time: 0 }); assert.ok(b2.res.warnings.some((w) => /anahtarı zaten/.test(w))); assert.equal(b2.expected.IFCSENSOR, undefined); } finally { off2(); }
  } finally { off(); }
  assert.equal(ifcExportContributions().length, 0);
});

test('IFCIDS: çizimin çıktısı örnek IDS\'ten geçer; dosya kaynağında eksik küme KALIR; rapor diyaloğu ve CSV', async () => {
  const { H, msgs, saved } = setup();
  const rep = await runIds({ H, idsText: SAMPLE_IDS, idsName: 'ornek.ids', source: 'drawing', dialog: false });
  assert.ok(rep.ok, JSON.stringify(rep.specs.filter((s) => s.status === 'fail')));
  assert.match(msgs[msgs.length - 1][0], /IDS GEÇTİ/);
  const bad = buildIfc({ H, settings: { ...ifcoutSettings(H.doc), custom: false } }).text;
  H.clicks.push(click('CSV'));
  const rep2 = await runIds({ H, idsText: SAMPLE_IDS, ifcText: bad, ifcName: 'eksik.ifc' });
  assert.equal(rep2.ok, false);
  assert.equal(msgs[msgs.length - 1][1], true);
  await new Promise((r) => setTimeout(r, 10));
  const csv = saved.find((s) => s.name.endsWith('_ids.csv'));
  assert.ok(csv, 'CSV kaydedildi');
  assert.match(csv.text, /KALDI/);
  // kaynak sorusu: iptal
  H.clicks.push(click('İptal'));
  assert.equal(await runIds({ H, idsText: SAMPLE_IDS }), null);
  // bozuk IDS
  assert.equal(await runIds({ H, idsText: '<bozuk>', ifcText: bad }), null);
  assert.match(msgs[msgs.length - 1][0], /IDS okunamadı/);
});

test('yeniden açma denetimi: sahte web-ifc ile tür sayıları karşılaştırılır, fark bildirilir', async () => {
  const { H } = setup();
  const b = buildIfc({ H, time: 0 });
  const mk = (delta) => ({
    IFCLIGHTFIXTURE: 1, IFCSPACE: 2,
    IfcAPI: class { async Init() {} OpenModel() { return 1; } GetLineIDsWithType(id, code) { const n = code === 1 ? b.expected.IFCLIGHTFIXTURE + delta : b.expected.IFCSPACE; return { size: () => n }; } CloseModel() {} },
  });
  const ok = await reopenCheck(b.text, b, { webIfc: mk(0) });
  assert.ok(ok.ok && ok.webifc.ok);
  assert.deepEqual(Object.keys(ok.webifc.counts).sort(), ['IFCLIGHTFIXTURE', 'IFCSPACE']);
  const bad = await reopenCheck(b.text, b, { webIfc: mk(1) });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.webifc.mismatches, ['IFCLIGHTFIXTURE']);
});

test('boş çizim: dışa aktarılacak nesne yok uyarısı, dosya yazılmaz', async () => {
  const { CadDocument } = await import('../src/document.js');
  const doc = new CadDocument();
  const { H, msgs, saved } = setup(doc);
  H.project = () => null;
  const b = await runExport({ H, ask: false });
  assert.equal(b.res.products.length, 0);
  assert.equal(saved.length, 0);
  assert.match(msgs[msgs.length - 1][0], /bulunamadı/);
});
