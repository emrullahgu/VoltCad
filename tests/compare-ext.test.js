// KARŞILAŞTIR eklentisi (src/ext/compare.js): sahte ana makineyle komutlar, kaplama, "al", bulut, rapor, .vcad kalıcılığı,
// dosya / sürüm kaynağı ve değişiklik sonrası yenileme.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, getHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { saveVersion } from '../src/versions.js';
import { encodeVcad } from '../src/vcadfile.js';
import {
  _compareState as S, _startWith, _acceptItems, _closeCompare, _drawOverlay, _versionStore, _otherFromFile, _renderPalette, _runCompare,
} from '../src/ext/compare.js';
import { docFromNative } from '../src/compare.js';

globalThis.Path2D ??= class { moveTo() {} lineTo() {} closePath() {} rect() {} };

const line = (x, y, extra = {}) => ({ type: 'LINE', layer: '0', startPoint: { x, y, z: 0 }, endPoint: { x: x + 10, y, z: 0 }, ...extra });
const circle = (x, y, r) => ({ type: 'CIRCLE', layer: '0', center: { x, y, z: 0 }, radius: r });

function setup() {
  const doc = new CadDocument();
  doc.addEntities('ilk', [line(0, 0), line(0, 20), circle(100, 100, 5), line(200, 0)]);
  doc.undoStack.length = 0;
  const other = docFromNative(structuredClone(doc.toNative()), 'eski.vcad');
  const msgs = [], saved = [], dialogs = [];
  const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(), append(...x) { this.kids.push(...x); }, replaceChildren(...x) { this.kids = x; } });
  let requests = 0, zoom = null;
  const ed = {
    doc, sel: new Set(), tool: null, currentLayer: '0', prompt: '', selectionChanged() {}, setPrompt(p) { this.prompt = p; },
    finishTool() { this.tool = null; },
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; if (registry.tools[n]) this.tool = registry.tools[n](this); else registry.actions[n]?.(this, {}); },
  };
  const H = {
    app: { inLayout: false, message: (m) => msgs.push(m), fileName: 'yeni.dxf' }, editor: ed,
    renderer: { request() { requests++; }, overlay: null, zoomBox(b) { zoom = b; }, toWorld: (x, y) => [x - 500, 500 - y], toScreen: (x, y) => [x + 500, 500 - y], W: 1000, H: 1000, view: { s: 1 }, darkBg: true },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, toast: (m) => msgs.push(m),
    openDlg: (build) => new Promise((resolve) => { const f = h('form'); build(f, resolve, () => {}); dialogs.push(f); }),
    confirm: async () => true, project: () => ({ list: [{ name: 'TP-1', circuits: [{ no: '1', desc: 'A', P: 1 }] }] }),
    saveBlob: async (...a) => { saved.push(a); return a[0]; }, renderLayers() {},
  };
  ed.app = H.app;
  _closeCompare(true);
  S.clouds = new Set(); S.saved = null; S.opts = { reverse: false, ignore: [], proximity: true, handles: true };
  setHost(H);
  return { doc, other, ed, H, msgs, saved, dialogs, requests: () => requests, zoom: () => zoom };
}
const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** Koşul sağlanana kadar bekler (en çok 10 s); sabit gecikmeli beklemenin yerine */
async function waitFor(cond, timeout = 10000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > timeout) return; await flush(5); }
}
const I = (d) => [...d.order];

test('komut, sekme, menü ve sistem değişkeni kayıtları', () => {
  for (const c of ['COMPARE', 'DWGCOMPARE', 'KARSILASTIR', 'KARŞILAŞTIR', '-COMPARE', '-KARSILASTIR', 'COMPARECLOSE', 'KARSKAPAT', 'COMPAREREVCLOUD', 'KARSBULUT', 'COMPAREEXPORT', 'KARSRAPOR', 'COMPAREACCEPT', 'KARSAL']) assert.ok(registry.commands[c], c);
  assert.notEqual(registry.commands.FARK, 'compare', 'FARK, SUBTRACT (bölge) komutuna aittir');
  assert.ok(registry.tools.comparecl);
  assert.ok(registry.tabs.some((t) => t.key === 'compare'));
  assert.ok(registry.menu.some((m) => /karşılaştır/i.test(m.label)));
  assert.ok(registry.sysvars.VCCOMPARETOL && registry.sysvars.VCCOMPAREDIM);
  assert.ok(registry.nativeHooks.some((k) => k.key === 'compare'));
});

test('karşılaştırma başlatma, kaplama çizimi, gezinme ve "al" (tek geri alma adımı)', async () => {
  const { doc, other, ed, msgs } = setup();
  const ids = I(doc);
  doc.modifyIds('taşı', [ids[1]], (e) => { e.startPoint.x += 50; e.endPoint.x += 50; });
  doc.deleteIds('sil', [ids[3]]);
  doc.addEntities('ekle', [line(300, 300)]);
  doc.undoStack.length = 0;
  await _startWith({ kind: 'file', name: 'eski.vcad' }, other, null);
  const r = S.res;
  assert.deepEqual([r.stats.added, r.stats.deleted, r.stats.moved], [1, 1, 1]);
  assert.match(msgs.at(-1), /Karşılaştırma \(eski\.vcad\): eklendi 1, silindi 1, taşındı 1/);
  assert.equal(r.panels.length, 1, 'geçerli çizimin pano cetveli karşı tarafta yok → eklendi');
  // kaplama: sahte bağlamla hatasız çizilir
  const calls = [];
  const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (...a) => { calls.push(k); return { width: 10 }; }), set: (t, k, v) => { t[k] = v; return true; } });
  _drawOverlay(ctx, getHostRenderer());
  assert.ok(calls.includes('stroke') && calls.includes('fillRect') && calls.includes('fillText'));
  // -KARSILASTIR: sonraki / önceki
  ed.run('-KARSILASTIR');
  const t = ed.tool;
  assert.match(t.prompt, /Dosya\(F\).*Kapat\(K\)/);
  t.onValue('N');
  assert.equal(S.focus, r.items[0].n);
  t.onValue('N'); t.onValue('P');
  assert.equal(S.focus, r.items[0].n);
  // Al (odaktaki): eklenen nesne silinir
  const added = r.items.find((it) => it.kind === 'added');
  assert.ok(_acceptItems([added]));
  assert.equal(doc.undoStack.length, 1);
  assert.equal(S.res.stats.added, 0);
  // tümünü al → fark yok; geri al → farklar döner
  assert.ok(_acceptItems(S.res.items));
  assert.equal(S.res.items.length, 0);
  assert.equal(doc.undoStack.length, 2);
  doc.undo();
  _runCompare();
  assert.equal(S.res.items.length, 2);
  t.onValue('K');
  assert.equal(S.res, null);
});

function getHostRenderer() { return getHost().renderer; }

test('revizyon bulutu: REVİZYON katmanı, tek adım, bulutlar karşılaştırmaya girmez; .vcad kalıcılığı', async () => {
  const { doc, other, ed, msgs } = setup();
  doc.modifyIds('yarıçap', [I(doc)[2]], (e) => { e.radius = 9; });
  doc.addEntities('ekle', [line(500, 500)]);
  doc.undoStack.length = 0;
  await _startWith({ kind: 'file', name: 'eski.vcad' }, other, null);
  const n0 = S.res.items.length;
  ed.run('KARSBULUT');
  assert.match(msgs.at(-1), /2 revizyon bulutu eklendi \(katman: REVİZYON/);
  assert.ok(doc.layers.has('REVİZYON'));
  assert.equal(doc.undoStack.length, 1);
  assert.equal(S.clouds.size, 2);
  assert.equal(S.res.items.length, n0, 'bulutlar "eklendi" sayılmaz');
  // .vcad: ayarlar + son özet + bulut UID'leri
  const hook = registry.nativeHooks.find((k) => k.key === 'compare');
  const data = hook.save(doc);
  assert.equal(data.clouds.length, 2);
  assert.match(data.last.summary, /eklendi 1/);
  S.clouds = new Set();
  hook.load(doc, structuredClone(data));
  assert.equal(S.clouds.size, 2);
  assert.equal(S.saved.last.source, 'eski.vcad');
  hook.load(doc, undefined);
  assert.equal(S.clouds.size, 0);
});

test('rapor: CSV ve PDF dışa aktarımı', async () => {
  const { doc, other, ed, saved } = setup();
  doc.addEntities('ekle', [line(500, 500)]);
  await _startWith({ kind: 'file', name: 'eski.vcad' }, other, null);
  ed.run('-KARSILASTIR');
  ed.tool.onValue('C');
  await flush(10);
  assert.equal(saved.at(-1)[0], 'yeni_karsilastirma.csv');
  assert.match(saved.at(-1)[1], /Eklendi/);
  ed.run('-KARSILASTIR');
  ed.tool.onValue('PDF');
  // PDF üretimi eşzamansız: sabit süre yerine kaydın kendisi beklenir (yüklü makinede de kararlı)
  await waitFor(() => saved.at(-1)?.[0] === 'yeni_karsilastirma.pdf');
  assert.equal(saved.at(-1)[0], 'yeni_karsilastirma.pdf');
  assert.equal(saved.at(-1)[2], 'application/pdf');
});

test('değişiklik kancası: düzenleme sonrası karşılaştırma gecikmeli yenilenir',async () => {
  const { doc, other } = setup();
  await _startWith({ kind: 'file', name: 'eski.vcad' }, other, null);
  assert.equal(S.res.items.length, 0);
  doc.addEntities('ekle', [line(700, 700)]);
  assert.equal(S.stale, true);
  await flush(320);
  assert.equal(S.stale, false);
  assert.equal(S.res.stats.added, 1);
});

test('kaynak: .vcad dosyası ve DWG/DXF ayrıştırıcı verisi; sürüm deposu', async () => {
  const { doc, H } = setup();
  const pack = encodeVcad({ ...doc.toNative(), panels: { list: [{ name: 'TP-9', circuits: [] }] } }, { zip: false });
  const buf = new TextEncoder().encode(pack.data).buffer;
  const v = await _otherFromFile({ name: 'proje.vcad', data: buf });
  assert.equal(v.doc.items.size, doc.items.size);
  assert.equal(v.panels.list[0].name, 'TP-9');
  H.app.parseCad = async () => ({ db: { header: { INSUNITS: 4 }, layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [line(1, 1), line(2, 2)] } });
  const d = await _otherFromFile({ name: 'x.dxf', data: new ArrayBuffer(4) });
  assert.equal(d.doc.items.size, 2);
  await assert.rejects(() => _otherFromFile({ name: 'x.txt', data: new ArrayBuffer(1) }), /dwg, \.dxf ve \.vcad/);
  // sürüm: bellek deposu (Node) — -KARSILASTIR → V → ad
  const store = await _versionStore();
  const native = structuredClone(doc.toNative());
  native.entities.push(line(900, 900));
  await saveVersion(store, native, { name: 'Sürüm 1', docKey: doc.uid, fileName: 'yeni.dxf' });
  H.editor.run('-KARSILASTIR');
  H.editor.tool.onValue('V');
  H.editor.tool.onValue('Sürüm 1');
  await waitFor(() => S.src?.kind === 'version' && S.res);
  assert.equal(S.src?.kind, 'version');
  assert.equal(S.res.stats.deleted, 1, 'sürümde olup şimdi olmayan nesne');
});

test('palet: sonuç yokken ve varken çizilir', async () => {
  const { other } = setup();
  const el = { replaceChildren(...x) { this.kids = x; }, append(...x) { this.kids.push(...x); }, kids: [], isConnected: true, classList: { contains: () => false } };
  _renderPalette(el);
  assert.ok(el.kids.length >= 2);
  await _startWith({ kind: 'file', name: 'eski.vcad' }, other, null);
  _renderPalette(el);
  assert.ok(el.kids.length >= 5);
});

test('karşı DWG/DXF belgesi genel yükleme kancalarını çalıştırmaz; UID ve içerik yine geri kurulur', async () => {
  const { H, msgs } = setup();
  const calls = [];
  const spy = (db, d) => calls.push(d);
  registry.loadHooks.push(spy);
  const hooksBefore = registry.loadHooks;
  try {
    H.app.parseCad = async () => ({ db: {
      header: { INSUNITS: 4 }, layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [line(1, 1), line(2, 2)],
      uids: { doc: 'KARSIBELGEUID01', layers: [{ name: '0', uid: 'KATMANUID0' }], blocks: [] },
    } });
    const d = await _otherFromFile({ name: 'karsi.dxf', data: new ArrayBuffer(4) });
    assert.equal(d.doc.items.size, 2);
    assert.equal(calls.length, 0, 'genel registerLoadHook kancası karşı belgede çalışmamalı');
    assert.equal(registry.loadHooks, hooksBefore, 'kanca listesi geri konur');
    assert.equal(d.doc.uid, 'KARSIBELGEUID01', 'UID geri kurulumu (uiddxf) yine yapılır');
    assert.equal(d.doc.layers.get('0').uid, 'KATMANUID0');
    assert.ok([...d.doc.items.values()].every((it) => it.e.uid), 'eksik nesne UID\'leri atanır');
    await flush(5);
    assert.ok(!msgs.some((m) => /DXF (kayıpsızlığı|uyumluluğu)|bölge/.test(m)), msgs.join(' | '));
    // gerçek açılış etkilenmez: aynı kanca normal yüklemede çalışır
    new CadDocument().load({ header: {}, layers: [], blocks: [], entities: [] }, 'gercek.dxf');
    assert.equal(calls.length, 1);
  } finally { registry.loadHooks.splice(registry.loadHooks.indexOf(spy), 1); }
});
