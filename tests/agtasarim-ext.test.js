// agtasarim arayüzü (src/ext/agtasarim.js): komutlar, AGGORUNUM (dry-run + uygula + yeniden üret + geri al),
// AGTASARIM uygula (proje + doc.net tek geri alma adımı), AGBELGE listeleri, iletişim kutuları, XDATA alanı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { generateViews, existingPages, applyWizard, currentDocBundle, currentNetModel } from '../src/ext/agtasarim.js';
import '../src/ext/netmodel.js';
import { CadDocument } from '../src/document.js';
import { csvHeader, docHeaders, DOC_CSV_KINDS } from '../src/export/net/doccsv.js';
import { WIZ_SAMPLE } from '../src/net/agwizard.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

function setup({ project = buildingProject(), net = buildingNet() } = {}) {
  const doc = new CadDocument();
  doc.net = net;
  const msgs = [], dialogs = [], saved = [];
  let setP = 0;
  const mk = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids, replaceChildren(...k) { this.kids = k.flat(); }, append(...k) { this.kids.push(...k.flat()); } });
  const h = (tag, attrs, ...kids) => mk(tag, attrs, kids.flat().filter((x) => x != null));
  const H = {
    app: { message: (m) => msgs.push(m), fileName: 'deneme.dxf' }, editor: { run() {} }, renderer: { request() {}, zoomExtents() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast: (m) => msgs.push(m), fmt: (v, d = 2) => (+v).toFixed(d),
    openDlg: (build) => new Promise((resolve) => { const f = mk('form', {}, []); build(f, resolve, () => {}); dialogs.push(f); }),
    project: () => project, saveProject() {}, saveBlob: (...a) => saved.push(a), renderLayers() {}, unitMm: () => 1, confirm: async () => true,
    setProject: () => { setP++; },
  };
  setHost(H);
  return { doc, project, H, msgs, dialogs, saved, setPCount: () => setP };
}
const find = (n, pred, out = []) => { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; };
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : (n.kids || []).map(text).join(''));
const tick = () => new Promise((r) => setTimeout(r, 0));

test('komutlar, menü, dışa aktarma ve XDATA alanı kayıtlı', () => {
  for (const c of ['AGTASARIM', 'AĞTASARIM', 'NETWIZARD', 'AGSIHIRBAZ']) assert.equal(registry.commands[c], 'agtasarim', c);
  for (const c of ['AGGORUNUM', 'AĞGÖRÜNÜM', 'MODPAFTA', 'NETVIEWS']) assert.equal(registry.commands[c], 'aggorunum', c);
  for (const c of ['AGBELGE', 'AĞBELGE', 'NETDOCCSV']) assert.equal(registry.commands[c], 'agbelge', c);
  assert.ok(registry.actions.agtasarim && registry.actions.aggorunum && registry.actions.agbelge);
  assert.ok(registry.menu.some((m) => /AGTASARIM/.test(m.label)));
  assert.ok(registry.exportItems.some((m) => /AGBELGE/.test(m.kbd || '')));
  const f = registry.xdataFields.find((x) => x.key === 'agview');
  assert.ok(f);
  const e = {};
  f.set(e, 'pg:NORMAL'); assert.equal(f.get(e), 'pg:NORMAL');
  f.set(e, 'kötü değer'); assert.equal(e._vcnet, 'pg:NORMAL');
  assert.equal(f.get({ _vcnet: 'x' }), '');
});

test('AGGORUNUM: dry-run belgeyi değiştirmez; uygula tek adım; yeniden üretim eski paftayı siler; geri al', () => {
  const { doc } = setup();
  const net = buildingNet();
  net.modes = [{ id: 'NORMAL', name: 'Normal', sw: { 'Q:G1': 'open' } }, { id: 'KUPLAJ', name: 'Kuplaj', sw: { 'M:ADP-B': 'open', 'Q:K1': 'closed', 'Q:G1': 'open' } }];
  doc.net = net;
  const pv = generateViews({ views: ['device', 'energy'] });
  assert.ok(pv.ok && pv.dryRun);
  assert.equal(pv.pages.length, 2);
  assert.equal(doc.items.size, 0);
  const n = pv.summary.added.length;
  assert.ok(n > 100);
  const r = generateViews({ views: ['device', 'energy'] }, { apply: true });
  assert.ok(r.ok);
  assert.equal(doc.items.size, n);
  assert.deepEqual([...existingPages(doc).keys()].sort(), ['KUPLAJ', 'NORMAL']);
  assert.ok(doc.layers.has('E-NET') && doc.layers.has('E-NET-ENR'));
  // yalnız bir modu yeniden üret: o modun eski nesneleri silinir
  const r2 = generateViews({ views: ['device', 'energy'], modes: ['NORMAL'] }, { apply: true });
  assert.ok(r2.ok);
  assert.equal(r2.removed, existingPages(doc).get('NORMAL').length);
  assert.equal(doc.items.size, n);
  doc.undo(); doc.undo();
  assert.equal(doc.items.size, 0);
  assert.equal(generateViews({ modes: ['YOK'] }).ok, false);
});

test('AGTASARIM uygula: proje + doc.net + ayarlar tek geri alma adımı; mod paftaları çizilir', () => {
  const S = setup();
  const before = JSON.stringify(S.project.list);
  const r = applyWizard(WIZ_SAMPLE, { mode: 'replace', draw: true });
  assert.deepEqual(r.added, ['ADP', 'KAT-1', 'KAT-2']);
  assert.deepEqual(S.project.list.map((p) => p.name), ['ADP', 'KAT-1', 'KAT-2']);
  assert.equal(S.project.source.Sr, 630);
  assert.equal(S.project.ext.loadflow.vdRef, 'lv');
  assert.equal(S.project.ext.dimension.dim.normProfile, 'TR-ETTY');
  assert.equal(S.project.ext.agtasarim.wizard.main.name, 'ADP');
  assert.equal(S.doc.net.sources[0].id, 'G1');
  assert.deepEqual(S.doc.net.modes.map((m) => m.id), ['NORMAL', 'EM-G1']);
  assert.ok(S.setPCount() >= 1, 'host.setProject çağrıldı');
  // BOYUTLANDIR uygulandı: motor devresi kesiti değişmiş olabilir; en az bir değişiklik raporlanır
  assert.ok(r.drawn?.ok);
  assert.equal(r.drawn.pages.length, 2);
  const M = currentNetModel();
  assert.ok(M.nodes.has('P:KAT-2'));
  // geri al: önce paftalar, sonra proje
  S.doc.undo();
  assert.equal(S.doc.items.size, 0);
  S.doc.undo();
  assert.equal(JSON.stringify(S.project.list), before);
  assert.equal(S.doc.net.sources.length, 2, 'eski ağ verisi');
  S.doc.redo();
  assert.deepEqual(S.project.list.map((p) => p.name), ['ADP', 'KAT-1', 'KAT-2']);
  // ad çakışması (ekle) hata verir, proje değişmez
  assert.throws(() => applyWizard(WIZ_SAMPLE, { mode: 'append', draw: false }), /ADP/);
});

test('AGBELGE: geçerli projenin listeleri şema başlıklarıyla', () => {
  setup();
  const B = currentDocBundle();
  for (const k of ['devices', 'settings', 'cables', 'selectivity', 'unevaluated']) assert.deepEqual(csvHeader(B[k]), docHeaders(k), k);
  assert.ok(DOC_CSV_KINDS.includes('shortcircuit'));
});

test('iletişim kutuları: sihirbaz adımları, AGGORUNUM ve AGBELGE çizilir', async () => {
  const S = setup();
  registry.actions.agtasarim();
  await tick(); await tick();
  const dlg = S.dialogs.at(-1);
  assert.ok(dlg, 'sihirbaz açıldı');
  assert.match(text(dlg), /Ağ tasarım sihirbazı/);
  assert.match(text(dlg), /Önizleme: .* tek hat \(deneme\): \d+ pafta, \+\d+/);
  // şablon: örnek, sonra her adım
  const selT = find(dlg, (n) => n.tag === 'select' && (n.kids || []).some((o) => text(o) === WIZ_SAMPLE.name))[0];
  selT.attrs.onchange({ target: { value: '__sample' } });
  for (const lab of ['2. Ana pano', '3. Beslemeler', '4. BOYUTLANDIR', '5. Rapor']) {
    const b = find(dlg, (n) => n.tag === 'button' && text(n) === lab)[0];
    assert.ok(b, lab);
    b.attrs.onclick();
    assert.doesNotMatch(text(dlg), /Önizleme: [^·]*hata:/);
  }
  assert.match(text(dlg), /VFD yükleri: 1 devre/);
  assert.match(text(dlg), /Arıza simülasyonu/);
  assert.match(text(dlg), /Dengesiz akış/);
  const csvBtn = find(dlg, (n) => n.tag === 'button' && text(n) === 'Rapor CSV')[0];
  csvBtn.attrs.onclick();
  assert.match(S.saved.at(-1)[0], /agtasarim_rapor\.csv$/);
  // AGGORUNUM
  registry.actions.aggorunum();
  await tick(); await tick();
  assert.match(text(S.dialogs.at(-1)), /Önizleme \(çizim henüz değişmez\)/);
  // AGBELGE
  registry.actions.agbelge();
  await tick(); await tick();
  const d3 = S.dialogs.at(-1);
  const zip = find(d3, (n) => n.tag === 'button' && text(n) === 'Tümü (ZIP)')[0];
  zip.attrs.onclick();
  assert.match(S.saved.at(-1)[0], /_ag_belgeleri\.zip$/);
  assert.ok(S.saved.at(-1)[1] instanceof Uint8Array);
});

test('AGTASARIM: favori adında Enter formu göndermez (sihirbaz kapanmaz), şablonu kaydeder', async () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), store = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } });
  try {
    const { dialogs } = setup();
    registry.actions.agtasarim();
    await new Promise((r) => setTimeout(r, 20));
    const inp = find(dialogs[0], (n) => n.tag === 'input' && n.attrs['aria-label'] === 'Favori şablon adı')[0];
    inp.value = 'Şablonum';
    let stopped = false;
    inp.attrs.onkeydown({ key: 'Enter', preventDefault() { stopped = true; } });
    assert.ok(stopped); assert.ok([...store.values()].some((v) => v.includes('Şablonum')));
  } finally { if (old) Object.defineProperty(globalThis, 'localStorage', old); else delete globalThis.localStorage; }
});
