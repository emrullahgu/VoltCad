// AYDRAPOR eklentisi (src/ext/lightreport.js): komut, iletişim kutusu, PDF kaydı, mahal ayarlarının proje verisinde
// saklanması, rapor motoru kaynakları, elektrik raporu bölümü ve ext-api kancaları. Sahte ana makine; veriler kurgusal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { registry, setHost, registerLightReportPart, registerLightEnergySource, lightEnergy } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { addFile } from '../src/light/phfile.js';
import { packField } from '../src/light/falsecolor.js';
import { currentModel, makeReport, _internal as X } from '../src/ext/lightreport.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 300 * Math.cos((g * Math.PI) / 180) + 50 : 0))], flux: 4000 });
const pl = (pts, extra = {}) => ({ type: 'LWPOLYLINE', layer: 'E-AYD-HESAP', colorIndex: 256, flag: 1, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...extra });
const ins = (name, x, y) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });

function node(tag, attrs, ...kids) {
  return { tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null),
    replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } };
}
function findAll(n, pred, out = []) {
  if (!n || typeof n !== 'object') return out;
  if (pred(n)) out.push(n);
  for (const k of n.kids || n.items || []) findAll(k, pred, out);
  return out;
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));

function setup() {
  const doc = new CadDocument();
  doc.units = 6; // metre
  const project = { ext: {} };
  const S = project.ext.photometry = { params: { Hm: 2.8, MF: 0.8, wp: 0.85, spacing: 0.5 }, runs: [], calc: {}, files: {}, types: [], blockMap: { ARM1: { type: 'A' } } };
  S.types.push({ id: 'A', hash: addFile(S, 'kurgu.ldt', LDT), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  S.runs.push({ name: 'Ofis', Eavg: 520, Emin: 350, Emax: 610, U0: 0.67, g2: 0.57, area: 24, wp: 0.85, MF: 0.8, nLum: 4, n: 96, sx: 0.5, sy: 0.5, measure: 'Eh', types: [{ id: 'A', n: 4 }] });
  const field = { nx: 12, ny: 8, sx: 0.5, sy: 0.5, ox: 0.25, oy: 0.25, mask: new Uint8Array(96).fill(1), values: Float64Array.from({ length: 96 }, (_, i) => 350 + (i % 12) * 20) };
  project.ext.lightviz = { settings: {}, last: { source: 'FOTOMETRI', name: 'Ofis', measure: 'Eh', ring: [0, 0, 6, 0, 6, 4, 0, 4], field: packField(field), MF: 0.8,
    insts: [[1.5, 1], [4.5, 1], [1.5, 3], [4.5, 3]].map(([x, y]) => ({ x, y, z: 2.8, typeId: 'A' })) } };
  project.ext.ugr = { params: {}, runs: [{ name: 'OFIS', eyes: [{ UGR: 18.4, LbSrc: 'yaklaşık' }] }], tables: [] };
  const saved = [];
  const ed = { doc, sel: new Set(), app: { message() {} }, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, this.app); } };
  const H = {
    app: { ...ed.app, fileName: 'kurgu.vcad' }, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, toast() {}, fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => project, saveProject: () => {}, unitMm: () => 1000, renderLayers() {},
    saveBlob: async (name, blob, type) => { saved.push({ name, bytes: new Uint8Array(await blob.arrayBuffer()), type }); },
    openDlg: (build) => new Promise((resolve) => {
      const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } };
      H.lastDlg = { f, resolve };
      build(f, resolve, () => {});
    }),
  };
  setHost(H);
  return { doc, ed, H, project, saved };
}

test('komut adları (Türkçe + İngilizce), menü, rapor kaynakları ve bölüm kaydı', () => {
  for (const c of ['AYDRAPOR', 'AYDINLATMARAPORU', 'ISIKRAPOR', 'IŞIKRAPOR', 'LIGHTREPORT']) assert.equal(registry.commands[c], 'lightreport', c);
  assert.equal(typeof registry.actions.lightreport, 'function');
  assert.ok(registry.menu.some((m) => m.kbd === 'AYDRAPOR'));
  assert.ok(registry.reportSources.aydinlatma_uygunluk && registry.reportSources.armatur_tipleri);
  assert.ok(registry.reportSources.aydinlatma_uygunluk.fields.every((f) => f.key && f.label));
});

test('model: FOTOMETRİ koşusu + son ızgara (plan), hesap yüzeyi + çizim armatürleri, UGR adla eşleşir', () => {
  const { doc } = setup();
  doc.addEntities('arm', [ins('ARM1', 1, 1), ins('ARM1', 3, 1), ins('ARM1', 20, 20)]);
  const [sid] = doc.addEntities('yüzey', [pl([[0, 0], [4, 0], [4, 2], [0, 2]], { _calcsurf: { r: 'task', o: 'h', z: 0.75, E: 500, U: 0.6, n: 'Masa', p: 'ORNEK-A' } })]);
  const uid = doc.items.get(sid).e.uid;
  assert.ok(uid);
  doc._lightcalc = { results: [{ uid, name: 'Masa', role: 'task', measure: 'Eh', n: 20, Em: 540, Emin: 400, Emax: 640, Uo: 0.74, g2: 0.63, area: 8, reqEm: 500, reqUo: 0.6, ok: true, MF: 0.8 }] };
  const M = currentModel();
  assert.deepEqual(M.rooms.map((R) => R.name), ['Ofis', 'Masa']);
  const [o, m] = M.rooms;
  assert.ok(o.plan.field && o.plan.lums.length === 4);
  assert.equal(o.ugr.value, 18.4);
  assert.equal(o.checks.length, 0, 'Ofis için gereksinim atanmamış');
  assert.equal(m.req.profile, 'ORNEK-A');
  assert.equal(m.nLum, 2, 'yüzey sınırı içindeki çizim armatürleri');
  assert.equal(m.ok, true);
  assert.equal(M.types[0].count, 3, 'çizimdeki tüm armatürler');
  const defs = X.surfaceDefs(doc, 1);
  assert.deepEqual(defs[uid].loops[0], [0, 0, 4, 0, 4, 2, 0, 2]);
});

test('AYDRAPOR: iletişim kutusunda profil ataması proje verisine yazılır; PDF oluştur kaydeder', async () => {
  const { H, project, saved, ed } = setup();
  ed.run('AYDRAPOR');
  const { f } = H.lastDlg;
  const sel = findAll({ kids: f.items }, (n) => n.tag === 'select' && findAll(n, (o) => o.tag === 'option' && o.attrs.value === 'ORNEK-A').length)[0];
  assert.ok(sel, 'mahal profil seçimi');
  sel.attrs.onchange({ target: { value: 'ORNEK-A' } });
  assert.equal(project.ext.lightreport.rooms.Ofis.profile, 'ORNEK-A');
  const ugrIn = findAll({ kids: f.items }, (n) => n.tag === 'input' && n.attrs.type === 'number');
  assert.ok(ugrIn.length >= 4);
  ugrIn[2].attrs.onchange({ target: { value: '19' } }); // UGRL
  assert.equal(project.ext.lightreport.rooms.Ofis.UGRL, 19);
  const M = currentModel();
  assert.equal(M.rooms[0].ok, true);
  assert.deepEqual(M.rooms[0].checks.map((c) => c.key), ['Em', 'Uo', 'UGR']);
  // proje bilgisi
  const nameIn = findAll({ kids: f.items }, (n) => n.tag === 'input' && n.attrs.value === 'kurgu')[0];
  nameIn.attrs.oninput({ target: { value: 'Kurgusal Ofis Binası' } });
  const btn = findAll({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === 'PDF oluştur')[0];
  await btn.attrs.onclick();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name, 'kurgu_aydinlatma_raporu.pdf');
  const s = Buffer.from(saved[0].bytes).toString('latin1');
  assert.ok(s.startsWith('%PDF'));
  assert.ok((s.match(/\/Type \/Page /g) || []).length >= 6);
  assert.match(s, /\/Subtype \/Image/);
  assert.match(s, /ZapfDingbats/);
  // "Alma" işareti mahali rapordan çıkarır, işaret kalkınca ayar temizlenir
  const skip = findAll({ kids: f.items }, (n) => n.tag === 'input' && n.attrs.type === 'checkbox' && !n.kids.length && n.attrs.checked === false && n.attrs.onchange && !String(n.attrs.onchange).includes('O[k]'));
  assert.ok(skip.length);
  skip[skip.length - 1].attrs.onchange({ target: { checked: true } });
  assert.equal(project.ext.lightreport.rooms.Ofis.skip, true);
  assert.equal(currentModel().rooms.length, 0);
});

test('rapor motoru kaynakları ve elektrik raporu bölümü', async () => {
  const { project } = setup();
  project.ext.lightreport = { meta: {}, rooms: { Ofis: { profile: 'ORNEK-A' } }, options: {} };
  const rows = registry.reportSources.aydinlatma_uygunluk.rows({});
  assert.equal(rows.length, 1);
  assert.equal(rows[0].room, 'Ofis'); assert.equal(rows[0].result, '✓'); assert.equal(rows[0].resultText, 'uygun');
  const types = registry.reportSources.armatur_tipleri.rows({});
  assert.equal(types[0].id, 'A'); assert.ok(!('_T' in types[0]));
  const D = new PdfDoc();
  for (const fn of registry.reportSections) { try { fn(D, { f: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)) }); } catch { /* diğer bölümler */ } }
  const { pages } = await D.render();
  const txt = pages.map((p) => Buffer.from(p.stream.filter ? inflateSync(Buffer.from(p.stream.data)) : p.stream.data).toString('latin1')).join('');
  assert.match(txt, /mahal uygunluk/, 'bölüm başlığı yazılır');
  // seçenek kapalıysa yazılmaz
  project.ext.lightreport.options.elreport = false;
  const D2 = new PdfDoc();
  for (const fn of registry.reportSections) { try { fn(D2, {}); } catch { /* */ } }
  const t2 = (await D2.render()).pages.map((p) => Buffer.from(p.stream.filter ? inflateSync(Buffer.from(p.stream.data)) : p.stream.data).toString('latin1')).join('');
  assert.doesNotMatch(t2, /mahal uygunluk/);
});

test('ext-api: registerLightReportPart (motor, kabul, sayfa) ve registerLightEnergySource', async () => {
  setup();
  const off1 = registerLightReportPart({ key: 'rad', label: 'Radyozite', engine: 'indirect', assume: () => ['Dolaylı bileşen: kurgusal yaklaşım'], render: (D) => D.para('RADYOZITE-SAYFASI', 9) });
  const off2 = registerLightEnergySource(() => ({ rows: [{ name: 'Ofis', area: 24, P: 160, LENI: 11, limit: 15, ok: true }], label: 'kurgusal enerji' }));
  const off3 = registerLightEnergySource(() => { throw new Error('bozuk'); });
  try {
    assert.equal(lightEnergy({}).label, 'kurgusal enerji');
    const M = currentModel();
    assert.equal(M.engine, 'indirect');
    assert.ok(M.assumptions.includes('Dolaylı bileşen: kurgusal yaklaşım'));
    assert.equal(M.energy.rows[0].LENI, 11);
    const { bytes } = await makeReport();
    const s = Buffer.from(bytes).toString('latin1');
    assert.ok(s.startsWith('%PDF'));
  } finally { off1(); off2(); off3(); }
  assert.equal(registerLightReportPart(null)(), undefined);
  assert.equal(lightEnergy({}), null);
  assert.equal(currentModel().engine, 'direct');
});
