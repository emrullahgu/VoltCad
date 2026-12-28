// Kilitli katman: KAYITLI BÜTÜN komutlar kilitli katmandaki nesnelerle denenir. Hiçbiri onları değiştirmez ya da silmez;
// bilerek değiştirenler aşağıdaki listede nedeniyle durur. Yeni bir komut listeye girmeden kilidi aşamaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, El, h } from './_dom.js';
import { cizim } from './_senaryo.js';
import { getHost, registry } from '../src/ext-api.js';
import { setActive } from '../src/ext/review.js';

installDom();
for (const k of ['setInterval', 'setTimeout']) { const f = globalThis[k]; globalThis[k] = (...a) => { const x = f(...a); x.unref?.(); return x; }; }
const BILEREK = new Map([
  ['undoprompt', 'geri alma, nesnenin eski hâlini geri getirir'], ['undoopts', 'geri alma'],
  ['audit', 'bozuk kaydın onarımı'], ['laytrans', 'katman çevirisi çizimin tamamı içindir'],
  ['checkstandards', 'standart denetimi çizimin tamamı içindir'], ['standards', 'standart denetimi çizimin tamamı içindir'],
  ['attsync', 'blok tanımının bütün kopyaları eşitlenir'], ['battman', 'blok tanımının bütün kopyaları eşitlenir'],
]);
const TEMEL = ['move', 'copy', 'rotate', 'erase', 'scale', 'mirror', 'explode', 'array', 'block', 'join', 'arraypolar', 'align', 'reverse', 'stretch', 'overkill', 'measure', 'divide', 'fillet', 'chamfer', 'break', 'lengthen', 'pedit', 'trim', 'extend', 'offset'];
const P = (x, y) => ({ x, y, z: 0 });
const nesneler = (l, x) => [
  { type: 'LINE', layer: l, startPoint: P(x, 0), endPoint: P(x + 100, 0) }, { type: 'LINE', layer: l, startPoint: P(x, 0), endPoint: P(x + 100, 0) }, { type: 'LINE', layer: l, startPoint: P(x, 0), endPoint: P(x, 100) },
  { type: 'CIRCLE', layer: l, center: P(x + 50, 50), radius: 20 }, { type: 'ARC', layer: l, center: P(x + 50, 150), radius: 20, startAngle: 0, endAngle: 2 },
  { type: 'LWPOLYLINE', layer: l, flag: 1, vertices: [[100, 0], [200, 0], [200, 100], [100, 100]].map(([a, b]) => ({ x: x + a, y: b, bulge: 0 })) },
  { type: 'TEXT', layer: l, text: 'kedı 12', startPoint: P(x + 10, 220), endPoint: P(0, 0), textHeight: 10, rotation: 0, halign: 0, valign: 0, styleName: 'Standard' },
  { type: 'MTEXT', layer: l, text: 'Selam 7', insertionPoint: P(x + 10, 290), textHeight: 10, rectWidth: 80, attachmentPoint: 1, rotation: 0, styleName: 'Standard' },
  { type: 'INSERT', layer: l, name: 'BLK', insertionPoint: P(x + 50, 350), xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [{ type: 'ATTRIB', layer: l, tag: 'AD', text: { type: 'TEXT', text: 'priz', startPoint: P(x + 50, 350), textHeight: 5, rotation: 0 } }] },
  { type: 'DIMENSION', layer: l, _native: true, dimensionType: 1, definitionPoint: P(x + 100, -30), subDefinitionPoint1: P(x, 0), subDefinitionPoint2: P(x + 100, 0), textPoint: P(x + 50, -30), measurement: 100, text: '', styleName: 'Standard' },
  { type: 'SPLINE', layer: l, flag: 8, degree: 3, degreeOfSplineCurve: 3, controlPoints: [P(x, 400), P(x + 20, 440), P(x + 60, 440), P(x + 80, 400)], knots: [0, 0, 0, 0, 1, 1, 1, 1], fitPoints: [] },
];
const bekle = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r)); };

/** kip 0: serbest ve kilitli birlikte seçili, kip 1: yalnız kilitli seçili, kip 2: seçim yok (istemde ALL ve tıklama) */
async function dene(ad, kip) {
  const R = cizim(), { ed, doc } = R, H = getHost(); let open = null;
  Object.assign(H, {
    h, $: (q) => document.querySelector(q), confirm: async () => true, saveBlob: async () => {},
    openDlg: (fn) => new Promise((res) => { const f = new El('form'); document.body.append(f); const son = (v) => { f.remove(); if (open === f) open = null; res(v); }; open = f; fn(f, son, () => son(null)); }),
  });
  R.app.confirm = async () => true; R.app.askText = async () => ({ text: 'yeni', height: 5, rotation: 0 });
  doc.addLayer('KİLİT', '#ff0000');
  doc.blocks.set('BLK', { name: 'BLK', position: P(0, 0), basePoint: P(0, 0), entities: [{ type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(5, 5) }] });
  const kilitli = doc.addEntities('k', nesneler('KİLİT', 0)), serbest = doc.addEntities('s', nesneler('0', 300));
  ed.r.view.cx = 250; ed.r.view.cy = 200;
  if (kip < 2) for (const id of kip ? kilitli : [...kilitli, ...serbest]) ed.sel.add(id);
  doc.layers.get('KİLİT').locked = true; ed.selectionChanged();
  const once = kilitli.map((id) => [id, JSON.stringify(doc.items.get(id).e)]);
  const adim = async (f) => { try { f(); } catch { /* burada yalnız kilit sınanır */ } await bekle(); };
  await adim(() => ed.run(ad));
  for (const g of ['ALL', '', [50, 0], [70, 50], '10', '', '']) {
    if (open) {
      const f = open, bs = f.querySelectorAll('button').filter((b) => !b.disabled), b = bs.find((q) => q.classList.contains('primary')) || bs.at(-1);
      await adim(() => { b?.click(); if (open === f) f.fire('submit'); });
      if (open === f) { f.remove(); open = null; break; }
      continue;
    }
    if (!ed.tool && !ed.pendingCommand) break;
    await adim(() => (typeof g === 'string' ? ed.input(g) : R.click(g)));
  }
  try { ed.cancel(true); } catch { /* yok say */ }
  await bekle(); setActive(false, { quiet: true }); document.body.replaceChildren(); // inceleme modu açık kalırsa sonraki komutlar hiç çalışmaz
  const bozuk = once.find(([id, j]) => JSON.stringify(doc.items.get(id)?.e) !== j);
  return bozuk ? `${ad} (kip ${kip}): ${JSON.parse(bozuk[1]).type}` : null;
}

test('kilitli katmandaki nesneyi hiçbir komut değiştirmez', async () => {
  const cw = console.warn, ce = console.error; console.warn = console.error = () => {};
  const dinleyen = process.listeners('unhandledRejection'), yut = () => {}; process.removeAllListeners('unhandledRejection'); process.on('unhandledRejection', yut); // düzenekte olmayan arayüz parçaları komutu kesebilir
  const adlar = [...new Set([...TEMEL, ...Object.keys(registry.tools), ...Object.keys(registry.actions)])].filter((n) => !BILEREK.has(n)).sort(), bozan = [];
  try { for (const n of adlar) for (const kip of [0, 1, 2]) { const b = await dene(n, kip); if (b) bozan.push(b); } } finally { console.warn = cw; console.error = ce; process.off('unhandledRejection', yut); for (const f of dinleyen) process.on('unhandledRejection', f); }
  assert.ok(adlar.length > 500, `denenen komut: ${adlar.length}`);
  assert.deepEqual(bozan, []);
});
