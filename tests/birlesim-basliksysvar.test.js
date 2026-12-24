// Ü1.10 (çizimde saklanan komut değişkenleri) ↔ Ü2.3 (DXF yama) ↔ Ü2.6 (DWG yerinde kayıt):
// başlık değişkeni değişince kayıt bunu ya yazar ya da reddeder; sessizce kaybetmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { SYSVARS } from '../src/sysvars.js';
import '../src/cmdvars.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dxfpatch.js';
import '../src/ext/actrec.js'; // başlık değişkeni kancası (uygulamada kendiliğinden yüklenir)
import { snapshotDoc, planInplace } from '../src/dwg/inplace/plan.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const open = (buf, name) => {
  const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, new Uint8Array(buf).buffer);
  const doc = new CadDocument(); doc.load(db, name); return { doc, db };
};
const sample = (f) => fs.readFileSync(new URL(`../samples/${f}`, import.meta.url));
const VARS = [['FILLETRAD', 12.5], ['PDMODE', 34], ['MIRRTEXT', 1], ['LTSCALE', 3], ['FILLMODE', 0], ['QTEXTMODE', 1]];

test('DXF: yalnız başlık değişkeni değişen çizim kaydedilip açılınca yeni değer gelir', () => {
  const { doc } = open(sample('example_2000.dxf'), 'a.dxf');
  const ctx = { doc, editor: null, app: null };
  for (const [n, v] of VARS) SYSVARS.set(n, v === SYSVARS.get(n, ctx) ? v + 1 : v, { ctx, source: 'command' });
  const want = Object.fromEntries(VARS.map(([n]) => [n, SYSVARS.get(n, ctx)]));
  const { doc: d2 } = open(Buffer.from(writeDxf2004(doc), 'latin1'), 'b.dxf');
  const got = Object.fromEntries(VARS.map(([n]) => [n, SYSVARS.get(n, { doc: d2, editor: null, app: null })]));
  assert.deepEqual(got, want);
});

for (const f of ['example_2000.dwg', 'example_2018.dwg']) {
  test(`DWG ${f}: başlık değişkeni değişince yerinde kayıt planı "değişiklik yok" demez`, () => {
    for (const [n, v] of VARS) {
      const { doc, db } = open(sample(f), f);
      const src = { version: db.dwgSource.version, layers: db.layers };
      const snap = snapshotDoc(doc, src);
      assert.equal(planInplace(doc, snap).ok, true, 'değişmemiş çizim');
      const ctx = { doc, editor: null, app: null };
      SYSVARS.set(n, SYSVARS.get(n, ctx) === v ? v + 1 : v, { ctx, source: 'command' });
      assert.equal(planInplace(doc, snap).ok, false, `${n} değişikliği sessizce kayboluyor`);
    }
  });
}
