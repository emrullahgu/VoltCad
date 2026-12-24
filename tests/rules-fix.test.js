// Dalga 2c-1 inceleme düzeltmeleri (kural motoru): DXF yok saymalarının ikinci gidiş-dönüşte korunması (_ruleIgn ↔ _uid
// sırası), yinelenen / boş devre numaralı satırların ayrı bulgular üretmesi, ReDoS riskli kalıpların reddi, DRW.GUCNUM iletisi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { uidTableFromLibredwg, dxfUidOptions } from '../src/uiddxf.js';
import { setHost } from '../src/ext-api.js';
import '../src/ext/dxfcompat.js';
// main.js ile aynı sıra (alfabetik): rules.js, vcad2.js'den önce yüklenir → "_ruleIgn" alanı "_uid"den önce geri yüklenir
import { R, runCheck, ignore, docState, cancelSchedule } from '../src/ext/rules.js';
import '../src/ext/vcad2.js';
import { evaluate, matchRestriction, parsePackJson, validatePack, unsafePattern, evalFacet } from '../src/rules.js';
import { rowIssues, computeProject } from '../src/panel.js';
import { getAttr, setAttr } from '../src/electrical.js';
import { fixture, panel } from './netgraph-fixtures.js';
import { budget } from './_env.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));
function reload(txt, into = new CadDocument()) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  into.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities,
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    uids: uidTableFromLibredwg(db.objects) }, 'geri.dxf');
  return into;
}
function hostFor(doc, project) {
  const H = { app: { inLayout: false, message() {} }, editor: { doc, sel: new Set() }, renderer: { request() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, toast() {}, project: () => project, saveProject() {} };
  cancelSchedule();
  R.findings = []; R.everRun = false; R.ctx = null;
  setHost(H);
  return H;
}

test('DXF: nesneye bağlı yok sayma iki gidiş-dönüşten sonra da korunur (kalıcı UID tembel okunur)', () => {
  const fx = fixture();
  const project = { ...fx.project, ext: {} };
  hostFor(fx.doc, project);
  runCheck();
  const lay = R.findings.find((f) => f.code === 'DRW.LAYER');
  assert.ok(lay);
  const uid = lay.refs.uids[0];
  ignore(lay);
  const txt1 = writeDxf2004(fx.doc);
  assert.match(txt1, /_ruleIgn/);
  // 1. yükleme
  const d2 = reload(txt1);
  hostFor(d2, project);
  assert.deepEqual(docState(d2).ignore.items[lay.id].uids, [uid], 'kalıcı UID kaydedilir (geçici değil)');
  runCheck();
  assert.equal(R.findings.find((f) => f.id === lay.id)?.state, 'ignored');
  // 2. kayıt + yükleme
  const txt2 = writeDxf2004(d2);
  assert.match(txt2, /_ruleIgn/, 'ikinci kayıtta da yazılır');
  const d3 = reload(txt2);
  hostFor(d3, project);
  assert.ok(docState(d3).ignore.items[lay.id]);
  runCheck();
  assert.equal(R.findings.find((f) => f.id === lay.id)?.state, 'ignored');
});

test('DXF: DXFUID 0 iken _ruleIgn yazılmaz (UID olmadan eşleşemez)', () => {
  const fx = fixture();
  hostFor(fx.doc, { ...fx.project, ext: {} });
  runCheck();
  ignore(R.findings.find((f) => f.code === 'DRW.LAYER'));
  const was = dxfUidOptions.enabled;
  try {
    dxfUidOptions.enabled = false;
    assert.doesNotMatch(writeDxf2004(fx.doc), /_ruleIgn/);
  } finally { dxfUidOptions.enabled = was; }
  assert.match(writeDxf2004(fx.doc), /_ruleIgn/);
});

test('yinelenen / boş devre numaralı satırlar ayrı bulgu üretir (rowIssues ile aynı sayı)', () => {
  const pn = panel('A', '', [['1', 1000], ['1', 1500], ['', 800], ['', 900]]);
  for (const c of pn.circuits) c.rcd = false;
  const P = computeProject([pn]).get('A');
  const rcdRows = P.rows.filter((row) => rowIssues(pn, row).some((x) => x.kind === 'rcd'));
  assert.equal(rcdRows.length, 4);
  const res = evaluate({ project: { list: [pn] } }, { packs: ['panel'] });
  const rcd = res.findings.filter((f) => f.code === 'PNL.RCD');
  assert.equal(rcd.length, 4);
  assert.equal(new Set(rcd.map((f) => f.id)).size, 4);
  // ilk satırın kimliği eskisiyle aynı kalır (yinelenmeyen numaralarda değişiklik yok)
  const one = panel('A', '', [['1', 1000]]);
  one.circuits[0].rcd = false;
  const single = evaluate({ project: { list: [one] } }, { packs: ['panel'] });
  const id1 = single.findings.find((f) => f.code === 'PNL.RCD').id;
  assert.ok(rcd.some((f) => f.id === id1));
});

test('ReDoS: iç içe sınırsız niceleyicili kalıplar reddedilir, eşleştirme donmaz', () => {
  for (const p of ['(a+)+', '(a*)*', '(a|aa)*', '(.*x){2,}', '(?<n>a+)+', '(a{1,3})+', '(a)\\1']) assert.ok(unsafePattern(p), p);
  for (const p of ['E-.*', '.*\\S.*', '\\s*[0-9]+([.,][0-9]+)?\\s*', '(ab)+', '(a{2})+', '[(+]+', '(?:E|X)-.*', 'VC_PRIZ.*']) assert.equal(unsafePattern(p), null, p);
  const t0 = Date.now();
  assert.equal(matchRestriction('a'.repeat(40) + '!', { pattern: '(a+)+' }), false);
  assert.ok(Date.now() - t0 < budget(1000));
  const json = JSON.stringify({ id: 'kotu', rules: [{ code: 'K.1', scope: 'entity', requirements: [{ facet: 'layer', value: { pattern: '(a+)+' } }] }] });
  const r = parsePackJson(json);
  assert.equal(r.pack, null);
  assert.ok(r.errors.some((e) => /geri izleme/.test(e)), JSON.stringify(r));
  assert.ok(validatePack({ id: 'iyi', rules: [{ code: 'I.1', scope: 'entity', requirements: [{ facet: 'layer', value: { pattern: 'E-.*' } }] }] }, { allowCode: false }).length === 0);
  // doğrulanmadan gelen kalıp: "sağlanmadı" (donmadan)
  const t = { type: 'LINE', get: (k) => (k === 'layer' ? 'a'.repeat(40) + '!' : null) };
  assert.equal(evalFacet(t, { facet: 'layer', value: { pattern: '(a+)+' } }, 'requirement'), false);
});

test('DRW.GUCNUM: birimli güç okunur; okunamayan metin bildirilir', () => {
  const fx = fixture();
  const e = [...fx.doc.items.values()].map((it) => it.e).find((x) => x.type === 'INSERT' && getAttr(x, 'GUC') != null);
  assert.ok(e);
  setAttr(fx.doc, e, 'GUC', '100W');
  assert.equal(getAttr(e, 'GUC'), '100W');
  const res = evaluate({ doc: fx.doc, project: fx.project }, { packs: ['drawing'] });
  const f = res.findings.find((x) => x.code === 'DRW.GUCNUM');
  assert.equal(f, undefined, 'parsePowerW 100W metnini okur');
  setAttr(fx.doc, e, 'GUC', '3x100');
  const g = evaluate({ doc: fx.doc, project: fx.project }, { packs: ['drawing'] }).findings.find((x) => x.code === 'DRW.GUCNUM');
  assert.match(g.message, /okunamıyor/);
});
