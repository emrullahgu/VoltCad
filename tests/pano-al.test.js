// Başka .vcad kopyasından pano alma (src/panelmerge.js, KARSILASTIR → Panolar)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, dugme, bekle } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import { normalizeNet } from '../src/net/model.js';
import * as PM from '../src/panelmerge.js';
import { encodeVcad } from '../src/vcadfile.js';
import { _compareState as S, _startWith, _otherFromFile, _renderPalette, _closeCompare } from '../src/ext/compare.js';
import { takeMarked as _takeMarked } from '../src/ext/panelpick.js';

const { panelChoices, takePanels, commitTakenPanels } = PM;
const J = (o) => JSON.parse(JSON.stringify(o));
const row = (no, o = {}) => ({ no, desc: 'Priz', P: 2, phase: 'L1', cable: 'NYM 3x2,5', S: 2.5, L: 20, In: 16, ...o });
const pano = (name, o = {}) => ({ ...newPanel(), name, circuits: [row('1'), row('2')], ...o });
/** Ortak başlangıç: ADP → TP1, TP2; ayarlar, ağ ve hakediş */
const taban = () => ({
  project: {
    cur: 1, source: null, meta: {}, list: [pano('ADP'), pano('TP1', { parent: 'ADP' }), pano('TP2', { parent: 'ADP' })],
    ext: {
      thermal: { panels: { TP1: { W: 600 }, TP2: { W: 700 } } }, faultsim: { grid: 'x', open: { 'B:TP1/1': true, 'B:TP2/1': true } },
      tcc: { devices: [{ id: 'd1', name: 'TP1 / 1', panelRef: 'C:TP1/1', In: 16 }, { id: 'd2', name: 'elle', In: 63 }] },
      progress: { items: [{ id: 'h1', panel: 'TP1', name: 'TP1/1', qty: 5 }] },
    },
  },
  net: normalizeNet({
    sources: [{ id: 'G1', kind: 'gen', name: 'Jeneratör', bus: 'TP1' }], couplings: [], buses: [{ name: 'TP1', sys: 'TT' }],
    switches: { 'M:TP1': { poles: 4 }, 'B:ADP/→TP2': { poles: 4 } }, lines: { 'B:TP1/1': { R1: 1 } }, loadConn: { 'C:TP1/1': { conn: 'a' } },
    modes: [{ id: 'M1', name: 'Normal', sw: { 'M:TP1': 'closed', 'Q:G1': 'open' } }],
  }),
});
const al = (a, b, names, o) => { const r = takePanels(a.project, a.net, b.project, b.net, names, o); a.net = r.net; return r.notes; };

test('liste: eklenen, silinen ve değişen pano eski / yeni değerleriyle; yalnız ayarı ya da ağ kaydı değişen pano da görünür; aynı kopyada fark yok', () => {
  const a = taban(), b = taban();
  assert.deepEqual(panelChoices(a.project, a.net, b.project, b.net), []);
  b.project.list[1].circuits[0].S = 4; b.project.list[1].mainIn = 80; b.project.ext.thermal.panels.TP2.W = 800; b.net.switches['B:ADP/→TP2'].poles = 3;
  b.project.list.push(pano('TP3')); a.project.list.push(pano('TP4'));
  const L = new Map(panelChoices(a.project, a.net, b.project, b.net).map((d) => [d.name, d]));
  assert.deepEqual([...L].map(([n, d]) => [n, d.kind]).sort(), [['TP1', 'modified'], ['TP2', 'modified'], ['TP3', 'added'], ['TP4', 'deleted']]);
  assert.deepEqual(L.get('TP1').rows.changed.map((c) => [c.no, c.field, c.from, c.to]), [['1', 'S', 2.5, 4]], 'bu projedeki → karşıdaki');
  assert.equal(L.get('TP1').props.find((p) => p.key === 'mainIn').to, 80);
  assert.deepEqual(L.get('TP2').settings, [{ path: ['thermal', 'panels', 'TP2', 'W'], from: 700, to: 800 }, { path: ['net', 'switches', 'B:ADP/→TP2', 'poles'], from: 4, to: 3 }], 'besleme şalteri alttaki panonundur');
});

test('alınan pano devreleri, ayarları ve ağ verisiyle gelir; işaretlenmeyen panolar, hakediş ve elle girilen kayıtlar değişmez', () => {
  const a = taban(), b = taban();
  Object.assign(b.project.list[1].circuits[0], { S: 4 }); b.project.list[1].circuits.push(row('3'));
  b.project.list[2].circuits[0].S = 10; b.project.ext.thermal.panels = { TP1: { W: 900 }, TP2: { W: 950 } };
  delete b.project.ext.faultsim.open['B:TP1/1']; b.project.ext.faultsim.open['B:TP1/3'] = true; b.project.ext.faultsim.grid = 'y';
  b.project.ext.tcc.devices[0].In = 20; b.project.ext.tcc.devices[1].In = 80; b.project.ext.progress.items[0].qty = 99;
  Object.assign(b.net, normalizeNet({ ...b.net, sources: [{ ...b.net.sources[0], params: { Sr: 250 } }], switches: { 'M:TP1': { poles: 3 }, 'B:ADP/→TP2': { poles: 3 } }, lines: {}, modes: [{ id: 'M1', name: 'Normal', sw: { 'M:TP1': 'open', 'Q:G1': 'closed' } }] }));
  const once = J(a);
  assert.deepEqual(al(a, b, ['TP1']), []);
  assert.deepEqual(a.project.list[1], b.project.list[1]);
  assert.deepEqual([a.project.list[0], a.project.list[2]], [once.project.list[0], once.project.list[2]]);
  assert.deepEqual(J(a.project.ext.thermal.panels), { TP1: { W: 900 }, TP2: { W: 700 } });
  assert.deepEqual(a.project.ext.faultsim, { grid: 'x', open: { 'B:TP2/1': true, 'B:TP1/3': true } });
  assert.deepEqual(a.project.ext.tcc.devices.map((d) => d.In), [20, 63]);
  assert.deepEqual(a.project.ext.progress, once.project.ext.progress, 'hakediş geçmişi');
  assert.equal(a.net.sources[0].params.Sr, 250); assert.deepEqual(a.net.lines, {});
  assert.deepEqual([a.net.switches['M:TP1'].poles, a.net.switches['B:ADP/→TP2'].poles], [3, 4]);
  assert.deepEqual(a.net.modes[0].sw, { 'M:TP1': 'open', 'Q:G1': 'closed' });
  assert.deepEqual(panelChoices(a.project, a.net, b.project, b.net).map((d) => d.name), ['TP2'], 'alınan panonun farkı kalmaz');
});

test('karşı kopyada bölüm ya da işletme modu hiç yoksa bu projedeki ayar silinmez', () => {
  const a = taban(), b = taban();
  delete b.project.ext.thermal; b.net.modes = []; b.project.list[1].circuits[0].S = 4;
  al(a, b, ['TP1']);
  assert.equal(a.project.ext.thermal.panels.TP1.W, 600); assert.equal(a.net.modes[0].sw['M:TP1'], 'closed');
});

test('eksik başvurular adıyla söylenir: üst pano, katalog kaydı, kuplaj barası, işletme modu, çizimde kalan devre; döngü', () => {
  const a = taban(), b = taban(), doc = new CadDocument();
  doc.addEntities('x', [{ type: 'LWPOLYLINE', layer: 'E-LINYE', vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }], _circuit: 'TP1/2' }]);
  b.project.list.push(pano('KAT'), pano('TP3', { parent: 'KAT' })); b.project.list[1].circuits = [row('1', { catalogId: 'ozel-1' })];
  b.project.ext.catalog = { items: [{ id: 'ozel-1' }] };
  b.net.couplings.push({ id: 'K1', name: 'Kuplaj 1', a: 'TP1', b: 'KAT', poles: 4, normal: 'open', dir: 'none', locked: false });
  b.net.modes.push({ id: 'M2', name: 'Acil', kind: 'emergency', sw: { 'M:TP1': 'open' }, allowParallel: false, active: true, note: '' });
  const n = al(a, b, ['TP1', 'TP3'], { doc }).join('\n');
  for (const re of [/TP3: üst pano "KAT"/, /ozel-1/, /Kuplaj 1.*"KAT"/, /Acil/, /TP1\/2 \(1\)/]) assert.match(n, re);
  const c = taban(), d = taban(); c.project.list[1].parent = 'TP2'; d.project.list[2].parent = 'TP1';
  assert.match(al(c, d, ['TP2']).join(), /döngüsü/);
});

test('aynı kimlikli kaynak bu projede işaretlenmemiş panodaysa üzerine yazılmaz ve söylenir', () => {
  const a = taban(), b = taban();
  b.net.sources = normalizeNet({ sources: [{ id: 'G1', kind: 'gen', name: 'Öteki', bus: 'TP2' }] }).sources;
  assert.match(al(a, b, ['TP2']).join(), /G1/);
  assert.deepEqual([a.net.sources.length, a.net.sources[0].name, a.net.sources[0].bus], [1, 'Jeneratör', 'TP1']);
  const c = taban();
  assert.match(al(c, b, ['TP1']).join(), /G1/); assert.equal(c.net.sources.length, 1, 'karşıda başka panoya geçmiş kaynak kaybolmaz');
});

test('pano adında "/" ve "→": yakın adlı panonun kaydı karışmaz; "__proto__" güvenli', () => {
  const a = taban(), b = taban();
  for (const x of [a, b]) x.project.list.push(pano('TP1/2', { circuits: [row('1')] }));
  b.project.ext.faultsim.open = { 'B:TP1/2': true, 'B:TP1/2/1': true };
  al(a, b, ['TP1/2']);
  assert.deepEqual(a.project.ext.faultsim.open, { 'B:TP1/1': true, 'B:TP2/1': true, 'B:TP1/2/1': true });
  b.project.list.push(pano('__proto__')); al(a, b, ['__proto__']);
  assert.equal(a.project.list.at(-1).name, '__proto__'); assert.equal({}.W, undefined);
});

test('kimliksiz kayıtlar (kompanzasyon, filtre, enjeksiyon): yalnız işaretlenen panonunki alınır, ötekinin aynı adlı / adsız kaydı değişmez', () => {
  const a = taban(), b = taban();
  for (const x of [a, b]) Object.assign(x.project.ext, {
    loadflow: { comp: [{ bus: 'TP1', Qc: 10 }, { bus: 'TP2', Qc: 20 }] },
    harmflow: { filters: [{ bus: 'P:TP1', name: '', p: 7 }, { bus: 'P:TP2', name: '', p: 7 }], inj: [{ bus: 'P:TP1', name: 'Enjeksiyon 1', I1: 100 }] },
  });
  b.project.ext.loadflow.comp[1].Qc = 50; b.project.ext.harmflow.filters[1].p = 14; b.project.ext.harmflow.inj = [{ bus: 'P:TP2', name: 'Enjeksiyon 1', I1: 30 }];
  const L = new Map(panelChoices(a.project, a.net, b.project, b.net).map((d) => [d.name, d]));
  assert.ok(L.get('TP2').settings.some((f) => f.from === 20 && f.to === 50), 'fark listede görünür');
  assert.deepEqual(al(a, b, ['TP2']), []);
  assert.deepEqual(a.project.ext.loadflow.comp, [{ bus: 'TP1', Qc: 10 }, { bus: 'TP2', Qc: 50 }]);
  assert.deepEqual(a.project.ext.harmflow.filters.map((f) => [f.bus, f.p]), [['P:TP1', 7], ['P:TP2', 14]]);
  assert.deepEqual(a.project.ext.harmflow.inj.map((f) => [f.bus, f.I1]), [['P:TP1', 100], ['P:TP2', 30]]);
  assert.deepEqual(panelChoices(a.project, a.net, b.project, b.net).map((d) => d.name), ['TP1']);
});

test('panosu dolaylı bağlı kimliksiz kayıt (sıralı kalkış adımı) alınmaz ama söylenir', () => {
  const a = taban(), b = taban();
  for (const x of [a, b]) x.project.ext.motorstart = { sequence: { steps: [{ t: 0, motors: ['C:TP1/1', 'C:TP2/1'] }] } };
  assert.deepEqual(al(a, b, ['TP1']), []);
  b.project.ext.motorstart.sequence.steps[0].motors = ['C:TP1/2', 'C:TP2/1'];
  assert.deepEqual(PM.looseDiffs(a.project, a.net, b.project, b.net), ['motorstart / sequence / steps']);
  assert.match(al(a, b, ['TP1']).join(), /motorstart \/ sequence \/ steps/);
  assert.deepEqual(a.project.ext.motorstart.sequence.steps[0].motors, ['C:TP1/1', 'C:TP2/1']);
});

test('karşı kopyada ağ modeli hiç yoksa bu projedeki kaynak, şalter ve hat silinmez', () => {
  const a = taban(), b = taban(), net = J(a.net);
  b.net = null; b.project.list[1].circuits[0].S = 4;
  assert.deepEqual(panelChoices(a.project, a.net, b.project, b.net).flatMap((d) => d.settings), []);
  al(a, b, ['TP1']); assert.equal(a.project.list[1].circuits[0].S, 4); assert.deepEqual(J(a.net), net);
});

test('kaynağın giriş hattı (I:) ve özel adlı şalterinin mod durumu panosuyla gelir', () => {
  const a = taban(), b = taban();
  for (const x of [a, b]) { x.net.sources[0].sw.id = 'GSW'; x.net.lines['I:G1'] = { R1: 1 }; x.net.modes[0].sw.GSW = 'open'; }
  b.net.lines['I:G1'] = { R1: 5 }; b.net.modes[0].sw.GSW = 'closed';
  al(a, b, ['TP1']);
  assert.equal(a.net.lines['I:G1'].R1, 5); assert.equal(a.net.modes[0].sw.GSW, 'closed');
});

test('geri al, silinen kaynağı ve kaydı eski sırasına koyar (kaynak sırası kök panonun ana şalterini kimin devraldığını belirler)', () => {
  const a = taban(), b = taban(), doc = new CadDocument();
  a.net.sources = normalizeNet({ sources: [{ id: 'T1', kind: 'trafo', name: 'T1', bus: 'TP1' }, { id: 'T2', kind: 'trafo', name: 'T2', bus: 'TP2' }] }).sources; b.net.sources = [];
  b.project.ext.tcc.devices.shift(); doc.net = a.net;
  const once = J([a.project, doc.net]);
  commitTakenPanels({ project: () => a.project, doc, other: b.project, otherNet: b.net, names: ['TP1'] });
  assert.deepEqual(doc.net.sources.map((s) => s.id), ['T2']); const sonra = J([a.project, doc.net]);
  doc.undo(); assert.deepEqual(J([a.project, doc.net]), once);
  doc.redo(); assert.deepEqual(J([a.project, doc.net]), sonra);
});

test('yinele, silinen panonun öteki kopyada bölümü olmadığı için korunan kaydını silmez; iki panosu da alınan kaynağın mod durumu gelir', () => {
  const a = taban(), b = taban(), doc = new CadDocument(); doc.net = a.net;
  b.project.list.splice(1, 1); delete b.project.ext.tcc; b.net.sources[0].bus = 'TP2'; b.net.modes[0].sw['Q:G1'] = 'closed';
  commitTakenPanels({ project: () => a.project, doc, other: b.project, otherNet: b.net, names: ['TP1', 'TP2'] });
  assert.equal(doc.net.sources[0].bus, 'TP2'); assert.equal(doc.net.modes[0].sw['Q:G1'], 'closed');
  const sonra = J([a.project, doc.net]); assert.equal(a.project.ext.tcc.devices.length, 2);
  doc.undo(); doc.redo(); assert.deepEqual(J([a.project, doc.net]), sonra);
});

async function pencere(a, b, extra) {
  const doc = new CadDocument(); doc.net = a.net;
  const H = kur({ project: a.project, doc, extra });
  const o = new CadDocument(); o.net = b.net;
  const native = J(o.toNative({ panels: b.project })); native.docExt = { ...native.docExt, net: J(b.net) };
  const f = await _otherFromFile({ name: 'öteki.vcad', data: new Uint8Array(typeof encodeVcad(native).data === 'string' ? new TextEncoder().encode(encodeVcad(native).data) : encodeVcad(native).data) });
  _closeCompare(true); await _startWith({ kind: 'file', name: 'öteki.vcad' }, f.doc, f.panels, f.net);
  const el = H.h('div'); _renderPalette(el);
  return { H, doc, el, kutu: (n) => el.querySelectorAll('input').find((x) => x.getAttribute('data-pano') === n) };
}

test('pencere: işaretlenen pano tek adımda gelir, geri alınır, yinelenir; aradaki düzenleme ve işaretlenmeyen pano korunur', async () => {
  const a = taban(), b = taban();
  b.project.list[1].circuits[0].S = 4; b.project.ext.thermal.panels.TP1.W = 900; b.project.list.push(pano('TP3', { parent: 'TP1' })); b.project.ext.busbar = { panels: { TP3: { report: true } } }; b.net.switches['M:TP1'].poles = 3;
  b.project.list.splice(0, 1); for (const p of b.project.list) if (p.parent === 'ADP') p.parent = '';
  const { H, doc, el, kutu } = await pencere(a, b), once = J({ list: a.project.list, ext: a.project.ext, net: doc.net });
  const now = () => J({ list: a.project.list, ext: a.project.ext, net: doc.net });
  assert.ok(!kutu('ADP').checked && !kutu('TP1').checked && !kutu('TP3').checked, 'hiçbir pano kendiliğinden işaretli değil');
  assert.match(el.textContent, /ADP — yalnız bu projede: işaretlenirse silinir/); assert.match(el.textContent, /~ 1 Kesit \(mm²\): 2,5 → 4/); assert.match(el.textContent, /~ Üst pano: ADP → /);
  assert.equal(await _takeMarked(), false); assert.deepEqual(now(), once, 'işaretsiz alınmaz');
  for (const n of ['ADP', 'TP1', 'TP3']) { const k = kutu(n); k.checked = true; k.onchange?.({ target: k }); k.fire?.('change'); }
  const adim = doc.undoStack.length;
  assert.equal(await _takeMarked(), true);
  assert.equal(doc.undoStack.length, adim + 1);
  assert.deepEqual(a.project.list.map((p) => [p.name, p.parent || '']), [['TP1', ''], ['TP2', ''], ['TP3', 'TP1']]);
  assert.equal(a.project.list[a.project.cur].name, 'TP1', 'gösterilen pano aynı kalır');
  assert.deepEqual(a.project.ext.busbar.panels, { TP3: { report: true } }); assert.equal(doc.net.switches['M:TP1'].poles, 3);
  const sonra = now();
  a.project.list.find((p) => p.name === 'TP1').circuits[1].desc = 'Aradaki'; a.project.list.find((p) => p.name === 'TP2').circuits[1].desc = 'Elle';
  doc.undo();
  once.list[2].circuits[1].desc = 'Elle'; assert.deepEqual(now(), once);
  doc.redo();
  sonra.list[0].circuits[1].desc = 'Aradaki'; sonra.list[1].circuits[1].desc = 'Elle'; assert.deepEqual(now(), sonra);
  _closeCompare(true);
});

test('pencere: onay verilmezse hiçbir şey değişmez; aynı adlı iki pano işaretlenemez; bütün panolar silinemez', async () => {
  const a = taban(), b = taban(); b.project.list = [pano('X')]; a.project.list.push(pano('TP2', { note: 'ikinci' }));
  const { H, kutu } = await pencere(a, b), once = J(a.project);
  assert.ok(kutu('TP2').disabled);
  H.onay = false; S.take.add('TP1'); assert.equal(await _takeMarked(), false); assert.deepEqual(J(a.project), once);
  assert.throws(() => takePanels(J({ list: [pano('A')], ext: {} }), null, { list: [pano('B')] }, null, ['A']), /en az bir pano/);
  _closeCompare(true);
});

test('salt okunur çizim (işlem reddedilir): pano verisi değişmeden kalır ve alındı denmez', async () => {
  const a = taban(), b = taban(); b.project.list[1].circuits[0].S = 4; b.net.switches['M:TP1'].poles = 3;
  const { H, doc } = await pencere(a, b), once = J([a.project, doc.net]), kanca = { before: () => 'veto' };
  registry.txHooks.push(kanca);
  try { S.take.add('TP1'); assert.equal(await _takeMarked(), false); } finally { registry.txHooks.splice(registry.txHooks.indexOf(kanca), 1); }
  assert.deepEqual(J([a.project, doc.net]), once); assert.ok(!H.toasts.some(([m]) => /pano alındı/.test(m)));
  _closeCompare(true);
});

test('pencere: kuplajın yalnız bir ucu işaretlenince değişen bir şey yoksa boş geri alma adımı yazılmaz, neden söylenir; durumlar Türkçe', async () => {
  const kup = { couplings: [{ id: 'K1', name: 'K1', a: 'TP1', b: 'TP2', normal: 'open' }] }, a = taban(), b = taban();
  Object.assign(a.net, structuredClone(kup)); Object.assign(b.net, structuredClone(kup)); b.net.couplings[0].normal = 'closed';
  const { doc, el, kutu } = await pencere(a, b), once = J([a.project.list, doc.net]), adim = doc.undoStack.length;
  assert.match(el.textContent, /Kuplajlar \/ K1 \/ Normal durum: açık → kapalı/);
  const k = kutu('TP1'); k.checked = true; k.onchange?.({ target: k }); k.fire?.('change');
  assert.equal(await _takeMarked(), false); assert.equal(doc.undoStack.length, adim); assert.deepEqual(J([a.project.list, doc.net]), once);
  _closeCompare(true);
});
