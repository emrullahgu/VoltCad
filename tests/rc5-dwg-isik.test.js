// rc5 denemesi: DWG'deki LIGHT nesnesi DXF kaydında sessizce kayboluyordu; okunamayan varlık türleri kayıp raporunda adıyla anılır
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { saveReport, saveHasIssues } from '../src/lossreport.js';
import { unreadEntities } from '../src/parsecore.js';

const env = await createEnv();
const bytes = (f) => new Uint8Array(fs.readFileSync(new URL(`../samples/${f}`, import.meta.url)));
const lights = (doc) => [...doc.items.values()].map((i) => i.e).filter((e) => e.type === 'LIGHT');
/** LIGHT kaydının AcDbLight bölümü: sayılar yuvarlanır (yazım biçimi farklı olabilir) */
const body = (e) => { const r = e._pass.raw; return r.slice(r.findIndex((p) => p[0] === 100 && p[1] === 'AcDbLight')).filter((p) => p[0] < 1000).map(([c, v]) => [c, c === 1 || c === 100 ? String(v) : +(+v).toFixed(6)]); };

test('DWG içindeki ışık açılır, DXF kaydında alanları ve katmanıyla kalır', () => {
  const ref = body(lights(openDocument(env, 'a.dxf', bytes('example_2000.dxf')).doc)[0]);
  for (const f of ['example_2000.dwg', 'example_2018.dwg']) {
    const { doc } = openDocument(env, f, bytes(f)), L = lights(doc);
    assert.equal(L.length, 1, f);
    assert.ok(doc.layers.has(L[0].layer) && /ADSK_SYSTEM_LIGHTS$/.test(L[0].layer), 'kendi katmanında');
    assert.deepEqual(body(L[0]), ref, f); // aynı çizimin AutoCAD'in yazdığı DXF'iyle aynı
    assert.deepEqual([saveReport(doc).kept.LIGHT, saveReport(doc).lost], [1, {}]);
    const back = lights(openDocument(env, 'b.dxf', new TextEncoder().encode(writeDxf2004(doc))).doc);
    assert.deepEqual(back.map(body), [ref], f);
  }
});

test('DWG\'den okunamayan varlık türü kayıp raporunda sayılır', () => {
  const nat = { ents: { A1: {} }, entTypes: [['A1', 'LIGHT'], ['A2', 'LINE'], ['A3', 'HELIX'], ['A4', 'HELIX'], ['A5', 'SEQEND'], ['A6', 'VERTEX_2D'], ['A7', 'ACAD_PROXY_ENTITY']] };
  assert.deepEqual(unreadEntities(nat, { entities: [{ handle: '0a2' }], blocks: [{ entities: [] }] }), { HELIX: 2 });
  const { doc } = openDocument(env, 'c.dwg', bytes('example_2000.dwg'));
  assert.deepEqual(doc._nat.lostEnt, {}, 'örnekte sessiz kayıp yok');
  doc._nat.lostEnt = { HELIX: 2 };
  const r = saveReport(doc);
  assert.equal(r.lost.HELIX, 2);
  assert.equal(saveHasIssues(r), true);
});
