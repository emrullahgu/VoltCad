// rc.6 denemesinde bulunan küçük pencere hataları: rol adı, pano listesi, Ze iletisi, katalog bildirimi, TESISATDENETIM düğmesi, güvenlik sorularında odak.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, settle } from './_diyalog.js';
import { newPanel } from '../src/panel.js';
import { panelDialog } from '../src/ui/panel-ui.js';
import { CadDocument } from '../src/document.js';

const si = globalThis.setInterval;
globalThis.setInterval = (...a) => { const q = si(...a); q.unref?.(); return q; };
const row = (o) => ({ no: '1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 15, cable: 'NYM 3x2,5', S: 2.5, curve: 'C', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...o });
const pano = (name, o = {}) => Object.assign(newPanel(), { name, circuits: [row()], feeder: { cable: 'NYY 5x16', L: 10, S: 16, mat: 'Cu' } }, o);
const TR = { SkQ: '', Sr: 400, uk: 4, Pk: 4.6, Ur: 400, c: 1.1 };

test('AGMODELI Rol sütunu Türkçe', async () => {
  const { netDialog } = await import('../src/ext/netmodel.js');
  const host = setup([pano('ADP')]); host.project().source = TR;
  const box = await openDialog(host, () => netDialog('model'));
  assert.match(box.textContent, /kaynak girişi/); assert.doesNotMatch(box.textContent, /incomer|feeder/);
});

test('pano listesi üst pano ve ad değişince yenilenir', async () => {
  const host = setup([pano('TP-2', { parent: 'DP-1' }), pano('DP-1')]), box = await openDialog(host, () => panelDialog());
  const pick = box.querySelectorAll('select')[0], txt = () => pick.options.map((o) => o.textContent);
  assert.deepEqual(txt(), ['TP-2 ← DP-1', 'DP-1']);
  const par = box.querySelectorAll('select').find((s) => s !== pick && s.options[0]?.textContent === '— kaynak —');
  par.value = ''; par.fire('change'); assert.deepEqual(txt(), ['TP-2', 'DP-1']);
  const ad = box.querySelectorAll('input').find((x) => x.value === 'TP-2'); ad.value = 'MUTFAK'; ad.fire('change'); assert.deepEqual(txt(), ['MUTFAK', 'DP-1']);
});

test('Ze iletisi: kaynak tanımlıysa eksik besleme boyu söylenir, kaynak istenmez', async () => {
  const ac = async (list, src) => { const host = setup(list); host.project().source = src; const b = await openDialog(host, () => panelDialog()); return b.textContent; };
  const bos = { cable: 'NYY 5x16', L: '', S: 16, mat: 'Cu' };
  let s = await ac([pano('ADP', { feeder: bos })], TR);
  assert.match(s, /ADP panosunun besleme kablosunda eksik ya da geçersiz: L \(m\)/); assert.doesNotMatch(s, /Ze yok/);
  s = await ac([pano('TP', { parent: 'ADP' }), pano('ADP', { feeder: bos })], TR); assert.match(s, /ADP panosunun besleme kablosunda/, 'üst panodaki eksik de adıyla');
  assert.match(await ac([pano('ADP', { feeder: bos })], null), /Ze yok/, 'kaynak da yoksa eski ileti');
  assert.doesNotMatch(await ac([pano('ADP')], TR), /Ze yok|Ze hesaplanamadı/);
});

test('katalog bildirimi: pencere adları ve gösterilen alan sayısı', async () => {
  const { changeText } = await import('../src/ext/catalog.js');
  const s = changeText([{ field: 'mainKind', from: '', to: 'MCCB' }, { field: 'mainIix', from: undefined, to: 10 }, { field: 'mainIi', to: 400 }, { field: 'mainCatalogId', to: 'x' }]);
  assert.equal(s, 'Katalogdan 3 alan güncellendi: Ana şalter tipi — → MCCB, Ana şalter Ii (×In) — → 10, Ana şalter Ii (A) — → 400');
  assert.doesNotMatch(changeText([{ field: 'catalogId', to: 'x' }]), /catalogId|0 alan/);
  assert.match(changeText([{ field: 'rcd', from: false, to: true }]), /KAK yok → var/);
});

test('TESISATDENETIM: pano düzeyi satırı çizimdeki pano sembolünü gösterir', async () => {
  const { auditInstallation } = await import('../src/autocircuit.js'), { ensureSymbolBlock } = await import('../src/symbols.js');
  const { ensureAttdefs, tagPanel } = await import('../src/electrical.js');
  const doc = new CadDocument(); ensureSymbolBlock(doc, 'VC_ANA_PANO');
  const e = { type: 'INSERT', name: 'VC_ANA_PANO', layer: 'E-PANO', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 };
  ensureAttdefs?.(doc, 'VC_ANA_PANO'); tagPanel(doc, e, 'DP-1');
  const [id] = doc.addEntities('p', [e]);
  const pn = pano('DP-1', { mainRcd: 300, mainRcdType: 'A', circuits: [row({ desc: 'İnverter klima', kind: 'diger', rcdType: 'F' })] });
  const q = auditInstallation(doc, { list: [pn] }, {}), L = [...q.badRows, ...q.uncheckedRows].filter((x) => x.no === '');
  assert.ok(L.length, 'pano düzeyi satırı var'); for (const x of L) assert.deepEqual(x.ids, [id]);
});

test('LISP / betik / kaydetme sorularında klavye odağı güvenli düğmede', async () => {
  const host = setup([pano('ADP')]); globalThis.window ||= globalThis;
  const PH = await import('../src/ext/pluginhost.js');
  const odak = async (fn) => {
    host.open = null; const r = fn(); // önceki pencerenin kapanması beklenir (pluginhost waitDlgFree)
    for (let i = 0; i < 100 && !host.open; i++) await new Promise((x) => { setTimeout(x, 50); });
    const a = host.open.querySelectorAll('button').filter((b) => b.getAttribute('autofocus') != null || b.autofocus);
    a[0]?.fire('click'); assert.equal(await r, false, 'odaktaki düğme izin vermez');
    return a.map((b) => b.textContent);
  };
  assert.deepEqual(await odak(() => PH.lispOpenGuard({ kind: 'lsp', name: 'a.lsp', code: '(princ)' })), ['Yüklenmesin']);
  assert.deepEqual(await odak(() => PH.lispOpenGuard({ kind: 'scr', name: 'a.scr', code: 'QSAVE\n' })), ['İptal']);
  assert.deepEqual(await odak(() => PH.lispOpenGuard({ kind: 'save', path: 'C:/a.dxf' })), ['Hayır, kaydetme']);
  assert.deepEqual(await odak(() => PH.lispGuard('b.lsp', '(princ)')), ['Yüklenmesin']);
});
