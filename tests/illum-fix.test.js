// 2d-L1 inceleme düzeltmeleri: tanımsız atanmış tip uyarısı ve kod yeniden adlandırma, IES TILT açısı (geometri 2/3),
// Hesap sekmesi alan kaynak açıklaması, fotometri saklama sınırları. Veriler sentetiktir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { registry, setHost } from '../src/ext-api.js';
import '../src/ext/photometry.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { resolveInstances, tiltFactor, poseMatrix, aimPose, prepareInstance, contribution, measureSpec } from '../src/light/illum.js';
import { addFile, MAX_FILE_CHARS, MAX_LIB_CHARS, libStoredChars } from '../src/light/phfile.js';
import { parseLdt } from '../src/photometry.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const D = Math.PI / 180;
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const isoText = (I = 1000, flux = 10000) => ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => I / 10)], flux });

function el(tag, attrs = {}, ...kids) {
  return { tag, attrs, kids: kids.flat().filter((k) => k != null), value: attrs.value ?? '', checked: !!attrs.checked, files: [],
    append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); }, replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, click() {} };
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : (n.kids || []).map(text).join(''));
function find(n, pred, out = []) { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; }
const button = (root, label) => find(root, (n) => n.tag === 'button' && text(n).includes(label))[0];

function setup(projectExt = {}) {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_SPOT');
  const project = { ext: projectExt };
  const msgs = [], dialogs = [];
  const ed = { doc, sel: new Set(), ucs: { a: 0 }, run(n) { const a = registry.commands[String(n).toUpperCase()] || n; registry.actions[a]?.(this, H.app); } };
  const H = {
    app: { inLayout: false, message: (m) => msgs.push(m) }, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; },
    h: el, toast: (m) => msgs.push(m), fmt: (v, d = 2) => (Number.isFinite(+v) ? (+v).toFixed(d) : '—'), renderLayers() {},
    openDlg: (build) => new Promise((resolve) => { const f = el('form'); dialogs.push(f); build(f, resolve, () => {}); }),
    project: () => project, saveProject() {}, unitMm: () => 1,
  };
  ed.app = H.app;
  setHost(H);
  return { doc, ed, H, project, msgs, dialogs };
}
const ins = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: 'E-AYDINLATMA', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0, ...extra });
const rect = (x0, y0, x1, y1) => ({ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] });

// ---------------------------------------------------------------- 1) tanımsız atanmış tip

test('resolveInstances: atanmış tip tanımsızsa yedek tiple hesaplanır ama sorun ve stale sayısı her zaman bildirilir', () => {
  const ph = parseLdt(isoText());
  const r = resolveInstances([{ x: 0, y: 0, a0: 0, s: 1, name: 'X', e: { type: 'INSERT', _illum: { t: 'A' } } }],
    { types: [{ id: 'LED60', ph }, { id: 'B', ph }], defaultType: 'B', Hm: 2.8, toM: 1 });
  assert.equal(r.instances.length, 1);
  assert.equal(r.instances[0].typeId, 'B');
  assert.equal(r.instances[0].src.staleType, 'A');
  assert.equal(r.stale, 1);
  assert.equal(r.issues.length, 1);
  assert.ok(/"A" tanımlı değil \(X\).*"B" ile hesaplandı/.test(r.issues[0]), r.issues[0]);
  // yedek de yoksa tek ileti, armatür atlanır
  const r2 = resolveInstances([{ x: 0, y: 0, a0: 0, s: 1, name: 'X', e: { type: 'INSERT', _illum: { t: 'A' } } }], { types: [{ id: 'B', ph }, { id: 'C', ph }], Hm: 2.8, toM: 1 });
  assert.equal(r2.instances.length, 0); assert.equal(r2.issues.length, 1); assert.equal(r2.stale, 0);
});

test('FOTOMETRİ: tanımsız atanmış tip (silinmiş tip) atlanmasa da diyalogda uyarı gösterilir', async () => {
  const { doc, ed, project, dialogs } = setup();
  const ids = doc.addEntities('armatür', [ins('VC_SPOT', 1000, 1000, { _illum: { t: 'A' } }), ins('VC_SPOT', 3000, 1000), rect(0, 0, 4000, 2000)]);
  ed.sel = new Set(ids);
  ed.run('FOTOMETRI');
  const S = project.ext.photometry;
  S.types.push({ id: 'B', hash: addFile(S, 'iso.ldt', isoText()), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  S.params.defType = 'B';
  const dlg = dialogs.at(-1);
  button(dlg, 'Hesapla').attrs.onclick();
  const out = text(dlg);
  assert.ok(/2 armatür \(B ×2\)/.test(out), out);
  assert.ok(out.includes('⚠ Armatür tipi "A" tanımlı değil'), out);
});

test('tip tablosu: kod yeniden adlandırılınca ARMATURTIPI atamaları (e._illum.t) da taşınır, geri alınabilir', () => {
  const S = { params: { defType: 'B' }, runs: [], calc: {}, files: {}, types: [] };
  S.types.push({ id: 'A', hash: addFile(S, 'iso.ldt', isoText()), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  S.types.push({ id: 'B', hash: addFile(S, 'iso2.ldt', isoText(500)), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  const { doc, ed, dialogs } = setup({ photometry: S });
  const ids = doc.addEntities('armatür', [ins('VC_SPOT', 1000, 1000, { _illum: { t: 'A', z: 3 } }), ins('VC_SPOT', 3000, 1000, { _illum: { t: 'B' } }), rect(0, 0, 4000, 2000)]);
  ed.sel = new Set(ids);
  ed.run('FOTOMETRI');
  const dlg = dialogs.at(-1);
  const codeInputs = find(dlg, (n) => n.tag === 'input' && n.value === 'A' && typeof n.attrs.onchange === 'function');
  assert.ok(codeInputs.length >= 1);
  codeInputs[0].attrs.onchange({ target: { value: 'LED60' } });
  assert.equal(S.types[0].id, 'LED60');
  assert.deepEqual(doc.items.get(ids[0]).e._illum, { t: 'LED60', z: 3 });
  assert.deepEqual(doc.items.get(ids[1]).e._illum, { t: 'B' });
  button(dlg, 'Hesapla').attrs.onclick();
  const out = text(dlg);
  assert.ok(/LED60 ×1, B ×1|B ×1, LED60 ×1/.test(out), out);
  assert.ok(!out.includes('tanımlı değil'), out);
  doc.undo();
  assert.equal(doc.items.get(ids[0]).e._illum.t, 'A');
});

// ---------------------------------------------------------------- 2) IES TILT

test('IES TILT: geometri 1/2/3 çarpanı armatür eğim açısıyla okunur (45° yönlendirilmiş projektör)', () => {
  const p = aimPose({ x: 0, y: 0, z: 10 }, { x: 10, y: 0, z: 0 });
  near(p.tilt, 45 * D, 1e-12);
  const R = poseMatrix(p.rotZ, p.tilt, 0);
  const t = { angles: [0, 30, 60], mult: [1, 0.8, 0.5] };
  for (const geometry of [1, 2, 3]) near(tiltFactor({ ...t, geometry }, R), 0.65, 1e-12, `geometri ${geometry}`);
  // yanal eğim de armatür eğimidir; eğimsiz armatürde çarpan M(0)
  near(tiltFactor({ ...t, geometry: 2 }, poseMatrix(0, 0, 30 * D)), 0.8, 1e-12);
  near(tiltFactor({ ...t, geometry: 3 }, poseMatrix(1.2, 0, 0)), 1, 1e-12);
  // prepareInstance k'ye yansır
  const ph = { ...parseLdt(isoText()), tilt: { ...t, geometry: 3 } };
  near(prepareInstance({ x: 0, y: 0, z: 10, rotZ: p.rotZ, tilt: p.tilt }, { id: 'P', ph }).k, 0.65, 1e-12);
});

// ---------------------------------------------------------------- 3) Hesap sekmesi alan kaynak açıklaması

test('contribution: alt kaynak sayısı (sub) döner; Hesap sekmesi alan kaynakta cos³γ açıklamasını göstermez', () => {
  const ph = parseLdt(isoText());
  const L = prepareInstance({ x: 0, y: 0, z: 1 }, { id: 'A', ph, emitL: 0.6, emitW: 0.6 });
  const near1 = contribution(L, 0, 0, 0, measureSpec('Eh'));
  assert.ok(near1.sub > 1);
  assert.ok(near1.E < near1.I, `${near1.E} < ${near1.I}`); // alan kaynak ortalaması nokta kaynaktan küçük
  assert.equal(contribution(L, 0, 0, -10, measureSpec('Eh')).sub, 1);
  const P = prepareInstance({ x: 0, y: 0, z: 1 }, { id: 'A', ph });
  assert.equal(contribution(P, 0, 0, 0, measureSpec('Eh')).sub, 1);

  const { project } = setup();
  const calc = registry.calcs.find((c) => c.key === 'photometry');
  const S0 = { params: {}, runs: [], calc: { src: 'file', h: 1, dx: 0, dy: 0, MF: 0.8, tilt: 0, roll: 0, type: 'A', phi: '' }, files: {}, types: [] };
  S0.types.push({ id: 'A', hash: addFile(S0, 'alan.ldt', isoText()), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0.6, emitW: 0.6 });
  project.ext.photometry = S0;
  const box = calc.render();
  const out = text(box);
  assert.ok(out.includes('alt kaynağa bölündü'), out);
  assert.ok(!out.includes('Eh = I · cos³γ / h² · MF'), out);
  // alan boyutu yoksa eski açıklama
  S0.types[0].emitL = 0; S0.types[0].emitW = 0;
  const out2 = text(calc.render());
  assert.ok(out2.includes('Eh = I · cos³γ / h² · MF'), out2);
});

// ---------------------------------------------------------------- 4) saklama sınırları

test('addFile: tek dosya ve toplam saklama sınırı aşılırsa hata, kütüphane değişmez; aynı içerik yeniden eklenebilir', () => {
  const lib = { files: {} };
  const big = 'x'.repeat(MAX_FILE_CHARS + 1);
  assert.throws(() => addFile(lib, 'dev.ldt', big), /çok büyük/);
  assert.equal(Object.keys(lib.files).length, 0);
  // sıkıştırılamayan (rastgele) metinlerle toplam sınıra ulaş
  const rnd = (n) => randomBytes(Math.ceil((n * 3) / 4)).toString('base64').slice(0, n);
  const texts = [];
  let threw = null;
  for (let i = 0; i < 20 && !threw; i++) {
    const t = rnd(MAX_FILE_CHARS * 0.6);
    try { addFile(lib, `f${i}.ldt`, t); texts.push(t); } catch (err) { threw = err; }
  }
  assert.ok(threw && /sınırı aşılıyor/.test(threw.message), String(threw));
  assert.ok(libStoredChars(lib) <= MAX_LIB_CHARS);
  const n = Object.keys(lib.files).length;
  assert.ok(n >= 1);
  addFile(lib, 'tekrar.ldt', texts[0]); // tekilleştirme: sınırda bile aynı içerik kabul edilir
  assert.equal(Object.keys(lib.files).length, n);
});
