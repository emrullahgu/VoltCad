// Karışık geri al / yinele zincirleri: başka kopyadan pano alma, alan düzenlemesi, devre ve pano silme, yeniden adlandırma, numara değiştirme,
// "Sıfırla" ve çizim düzenlemesi rastgele sırayla. Her adımdan sonraki durum, geri alırken ve yinelerken aynen dönmelidir; kaydet → aç da değiştirmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { setHost } from '../src/ext-api.js';
import '../src/ext/netmodel.js';
import '../src/ext/sweeptray.js';
import { newPanel } from '../src/panel.js';
import { normalizeNet } from '../src/net/model.js';
import { renamePanel, removePanel, removeCircuit, circuitTracker, fieldEdits, replaceProject } from '../src/panelkeys.js';
import { world, sleep, memStore } from './_sekme-world.js';
import { projectKeys, storeProject } from '../src/tabs/projects.js';
import { commitTakenPanels, panelChoices } from '../src/panelmerge.js';

const J = (o) => JSON.parse(JSON.stringify(o ?? null));
/** Anahtar sırası veri değildir; dizi sırası veridir */
const sirali = (o) => (Array.isArray(o) ? o.map(sirali) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sirali(o[k])])) : o);
/** Yaprak farkları (şimdi ≠ beklenen) */
const fark = (a, b, yol = '') => (a && b && typeof a === 'object' && typeof b === 'object' ? [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => fark(a[k], b[k], `${yol}|${k}`)) : a === b ? [] : [`${yol}: ${JSON.stringify(a)?.slice(0, 120)} ≠ ${JSON.stringify(b)?.slice(0, 120)}`]);
const rng = (s) => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const row = (no, o = {}) => ({ no, desc: `Priz ${no}`, P: 2, phase: 'L1', cable: 'NYM 3x2,5', S: 2.5, L: 20, In: 16, ...o });

function taban() {
  const P = { cur: 0, source: { Sr: 400 }, meta: { ad: 'x' }, list: ['ADP', 'TP1', 'TP2', 'D/1'].map((name, i) => ({ ...newPanel(), name, parent: i ? 'ADP' : '', circuits: ['1', '2', '3'].map((n) => row(n)) })) };
  const N = P.list.map((p) => p.name), each = (f) => Object.assign({}, ...N.flatMap((n) => ['1', '2', '3'].map((c) => f(n, c))));
  P.ext = {
    thermal: { amb: 35, panels: Object.fromEntries(N.map((n, i) => [n, { W: 100 * i, dev: { 'c:1': i } }])) }, faultsim: { grid: 'x', open: each((n, c) => ({ [`B:${n}/${c}`]: true })) },
    harmflow: { loads: each((n, c) => ({ [`C:${n}/${c}`]: { spec: `${n}-${c}` } })), pcc: 'TP1' }, tcc: { devices: N.map((n) => ({ id: `d-${n}`, name: n, panelRef: `C:${n}/1` })) },
    mvprot: { devices: [], pairs: Object.fromEntries(N.map((n) => [`k-${n}`, { Imax: 900, src: `pano:${n}` }])) },
    progress: { periods: [{ id: 'h', measures: [{ note: 'TP1/1', panel: 'TP1', qty: 5 }] }] },
  };
  const net = normalizeNet({ sources: [{ id: 'G1', kind: 'gen', name: 'Jen', bus: 'TP1' }], couplings: [{ id: 'K1', name: 'K', a: 'TP1', b: 'TP2', normal: 'open' }], buses: [{ name: 'TP1', sys: 'TT' }],
    switches: { 'M:TP1': { poles: 4 }, 'B:ADP/→TP2': { poles: 4 }, 'B:D/1/2': { poles: 2 } }, lines: { 'B:TP1/1': { R1: 1 }, 'B:TP2/3': { R1: 2 } }, loadConn: { 'C:TP1/2': { conn: 'a' } }, modes: [{ id: 'M1', name: 'Yedek', sw: { 'M:TP1': 'closed', 'Q:G1': 'open' } }] });
  const doc = new CadDocument(); doc.net = net;
  doc._tray3d = { settings: {}, sel: each((n, c) => ({ [`${n}/${c}`]: { on: true, od: 12 } })) };
  doc.vcSchemgen = { pages: [], settings: { overrides: { 'TP1/1': 'yy', 'TP2/2': 'dol' } } };
  return { P, doc };
}
/** Karşı kopya: panoların bir bölümü değişmiş, eklenmiş, silinmiş */
function karsi(r) {
  const { P, doc } = taban(), n = doc.net;
  for (const p of P.list) for (const c of p.circuits) if (r() < 0.3) c.S = [4, 6, 10][Math.floor(r() * 3)];
  if (r() < 0.5) P.list.splice(1 + Math.floor(r() * 3), 1);
  if (r() < 0.6) { P.list.push({ ...newPanel(), name: 'TP9', parent: 'TP1', circuits: [row('1')] }); P.ext.thermal.panels.TP9 = { W: 9 }; n.switches['M:TP9'] = { poles: 3 }; }
  const q = P.list[Math.floor(r() * P.list.length)]; q.circuits.push(row('7')); q.circuits.splice(0, 1); P.ext.harmflow.loads[`C:${q.name}/7`] = { spec: 'yeni' }; delete P.ext.faultsim.open[`B:${q.name}/2`];
  if (r() < 0.3) delete P.ext.thermal; if (r() < 0.3) n.sources = [];
  return { other: P, otherNet: normalizeNet(n) };
}

function zincir(tohum, adim, kopya = tohum % 3 === 0, yan = null) {
  const r = rng(tohum), any = (L) => L[Math.floor(r() * L.length)], T = taban(), doc = T.doc;
  let P = T.P, ad = 0; const get = () => P, sayi = {};
  setHost({ app: { message() {} }, editor: {}, modelDoc: doc, doc, toast() {}, project: get });
  yan?.(doc);
  const hal = () => sirali(J([P.list, P.source ?? null, P.ext || {}, doc.net, doc._tray3d?.sel ?? {}, doc.vcSchemgen, doc.order.map((id) => doc.items.get(id).e)]));
  const edit = {
    al: () => { const k = karsi(r), L = panelChoices(P, doc.net, k.other, k.otherNet).filter((d) => !d.blocked).map((d) => d.name).filter(() => r() < 0.5); if (L.length && (P.list.some((p) => !L.includes(p.name)) || L.some((n) => k.other.list.some((p) => p.name === n)))) commitTakenPanels({ project: get, doc, ...k, names: L }); },
    alan: () => { const pn = any(P.list), e = fieldEdits({ project: get, doc, list: () => [pn] }), c = any(pn.circuits); if (c && r() < 0.6) { c.S = Math.round(r() * 100); c.not = 'n' + ad++; } else if (r() < 0.5) { pn.mainIn = ad++; delete pn.not; } else { pn.not = 'p' + ad++; P.source = { Sr: ad }; } e.commit('alan'); },
    devresil: () => { const pn = any(P.list), c = any(pn.circuits); if (c) removeCircuit({ project: get, doc, pn, c, track: circuitTracker(get, pn, () => doc) }); },
    panosil: () => { if (P.list.length > 1) removePanel({ project: get, doc, pn: any(P.list) }); },
    ad: () => { const pn = any(P.list), to = any(['X' + ad++, `${pn.name}/A`, 'TP9', 'TP2']); if (!P.list.some((p) => p.name === to)) renamePanel({ project: get, doc, pn, to }); },
    no: () => {
      const pn = any(P.list), tr = circuitTracker(get, pn, () => doc); if (pn.circuits.length < 2) return;
      const [a, b] = [any(pn.circuits), any(pn.circuits)];
      if (a !== b && r() < 0.5) [a.no, b.no] = [b.no, a.no]; else a.no = String(20 + ad++);
      tr();
    },
    // numara yinelenirken (yazarken) silme: bekleyen değişiklik ve silme tek adımdır, geri al son tekil numaralara döner
    yinesil: () => {
      const pn = any(P.list), tr = circuitTracker(get, pn, () => doc); if (pn.circuits.length < 2) return;
      const a = any(pn.circuits), b = any(pn.circuits.filter((c) => c !== a)); a.no = b.no; tr();
      removeCircuit({ project: get, doc, pn, c: any([a, b]), track: tr });
    },
    sifirla: () => { if (r() < 0.8) return; replaceProject({ project: get, setProject: (p) => { P = p; }, doc, next: { list: [newPanel()], cur: 0 }, label: 'Sıfırla' }); },
    ciz: () => { const pn = any(P.list); doc.addEntities('Çiz', [{ type: 'LINE', layer: '0', _circuit: `${pn.name}/1`, startPoint: { x: ad++, y: 0, z: 0 }, endPoint: { x: 1, y: 1, z: 0 } }]); },
    cizsil: () => { if (doc.order.length) doc.deleteIds('Sil', [any(doc.order)]); },
  };
  const H = [hal()], iz = [];
  const kontrol = (ne) => { const f = fark(hal(), H[doc.undoStack.length]); assert.ok(!f.length, `tohum ${tohum} ${ne}: ${iz.join(' ')}\n${f.slice(0, 8).join('\n')}`); };
  for (let i = 0; i < adim; i++) {
    const x = r();
    if (kopya && x > 0.97) { iz.push('kopya'); P = structuredClone(P); } // sekme değişimi / AGTASARIM: proje nesnesi kopyasıyla değişir, içerik aynı
    if (x < 0.2 && doc.undoStack.length) { iz.push('<'); doc.undo(); kontrol('geri al'); continue; }
    if (x < 0.35 && doc.redoStack.length) { iz.push('>'); doc.redo(); kontrol('yinele'); continue; }
    const k = any(Object.keys(edit)), n = doc.undoStack.length, once = hal(); iz.push(k); edit[k](); yan?.(doc);
    if (doc.undoStack.length === n) { assert.deepEqual(hal(), once, `${k} adımsız değiştirdi: ${iz.join(' ')}`); continue; }
    assert.equal(doc.undoStack.length, n + 1, k); H.length = n + 1; H.push(hal()); sayi[k] = (sayi[k] || 0) + 1;
  }
  while (doc.undoStack.length) { iz.push('<'); doc.undo(); kontrol('geri al'); }
  while (doc.redoStack.length) { iz.push('>'); doc.redo(); kontrol('yinele'); }
  // kaydet → aç
  if (tohum % 10 === 0) {
    const o = J(doc.toNative({ panels: P })), d2 = new CadDocument(); d2.loadNative(J(o), 'a.vcad');
    assert.deepEqual(fark(sirali([o.panels, d2.net ?? null, d2._tray3d?.sel ?? {}]), sirali(J([P, doc.net, doc._tray3d?.sel ?? {}]))), [], `tohum ${tohum} kaydet → aç`);
    assert.deepEqual(d2.order.map((id) => d2.items.get(id).e._circuit), doc.order.map((id) => doc.items.get(id).e._circuit));
    assert.deepEqual(panelChoices(P, doc.net, o.panels, d2.net), [], 'açılan kopyada alınacak pano farkı yok');
  }
  while (doc.undoStack.length) { iz.push('<'); doc.undo(); kontrol('geri al'); }
  return { sayi };
}

test('1500 rastgele zincir: her geri al / yinele o andaki durumu aynen getirir', () => {
  const top = {};
  for (let s = 1; s <= 1500; s++) for (const [k, n] of Object.entries(zincir(s, 14).sayi)) top[k] = (top[k] || 0) + n;
  for (const k of ['al', 'alan', 'devresil', 'yinesil', 'panosil', 'ad', 'no', 'sifirla', 'ciz', 'cizsil']) assert.ok(top[k] >= 100, `${k}: ${top[k]}`);
});

test('başlangıç ekranında alan düzenlemesi, silme ve ad değişikliği geri alınır ama belge boş kalır: panolar yeni çizime geçer, not kalkar ve geri alınca döner', async () => {
  const proje = () => ({ list: [{ ...newPanel(), name: 'DP-7', circuits: [row('1'), row('2')] }, { ...newPanel(), name: 'DP-8', parent: 'DP-7', circuits: [] }], cur: 0 });
  const ac = async () => { const s = memStore(); storeProject(s, projectKeys({ filePath: 'C:/villa.dxf' }), proje()); const w = world({ over: { store: s } }); w.setProject(proje()); await sleep(2); return w; };
  const edits = {
    alan: (o, pn) => { const e = fieldEdits(o); pn.circuits[0].P = 9; e.commit('alan'); }, devre: (o, pn) => removeCircuit({ ...o, pn, c: pn.circuits[1], track: circuitTracker(o.project, pn, () => o.doc) }),
    pano: (o) => removePanel({ ...o, pn: o.project().list[1] }), ad: (o, pn) => renamePanel({ ...o, pn, to: 'YENI' }),
    no: (o, pn) => { const tr = circuitTracker(o.project, pn, () => o.doc); pn.circuits[0].no = '9'; tr(); },
  };
  for (const [k, f] of Object.entries(edits)) {
    const w = await ac(); assert.match(w.tabs.startNote(), /villa\.dxf/);
    f({ project: () => w.project, doc: w.doc }, w.project.list[0]); const sonra = J(w.project);
    assert.equal(w.doc.undoStack.length, 1, k); assert.equal(w.tabs.isBlank(), true, k); assert.equal(w.doc.dirty, false, k); assert.equal(w.tabs.startNote(), '', k); assert.equal(w.tabs.startTyped(), true, k);
    w.doc.undo(); assert.equal(w.tabs.isBlank(), true, k); assert.match(w.tabs.startNote(), /villa\.dxf/, k); w.doc.redo();
    w.neu(); await sleep(2); assert.deepEqual(J(w.project), sonra, k); assert.equal(w.doc.dirty, true, `${k}: yeni çizimde kaydedilmemiş sayılır`);
  }
  // çizimde başka değişiklik de varsa belge boş sayılmaz
  const w = await ac(); w.doc.commit('Katman', [], { undo() {}, redo() {} }); edits.alan({ project: () => w.project, doc: w.doc }, w.project.list[0]); assert.equal(w.doc.dirty, true); assert.equal(w.tabs.isBlank(), false);
});

test('nesne dışı durumun geri alınması (src/sidestate.js) etkinken de aynı zincirler: her iş yine tek adım, durum aynen', async () => {
  const { settleSide } = await import('../src/sidestate.js');
  for (let s = 1; s <= 600; s++) zincir(s, 14, s % 3 === 0, settleSide);
});
