// Şablonlar, 4. bağımsız inceleme: iki tarayıcı sekmesinin ortak listesi, SAVETEMPLATE kayıp iletisi, yeni çizimin tarihi.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fixtureDoc } from './dwgwrite-fixture.js';
import { open } from './raster-fixture.js';
import { checkDxf } from './dxf-structure.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { lastPatchReport } from '../src/dxf/patchwriter.js';
import { registry, setHost, getSysvar } from '../src/ext-api.js';
import { timeOf, julian } from '../src/ext/cmdparity.js';

// Şablon listesi depoyu modül yüklenirken alır: önce depo, sonra eklenti
const kv = new Map(), KEY = 'voltcad.templates';
let full = false;
Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: (k) => kv.get(k) ?? null, setItem: (k, v) => { if (full) throw new Error('QuotaExceededError'); kv.set(k, String(v)); }, removeItem: (k) => kv.delete(k) } });
await import('../src/ext/templates.js');
const T = registry.templates, saved = () => JSON.parse(kv.get(KEY));

const said = [], idb = new Map();
const app = { fileName: 'proje.dxf', fileOps: {} };
setHost({ app, modelDoc: new CadDocument(), toast: (m, e) => said.push([m, !!e]), h: (tag, a = {}, ...kids) => ({ tag, ...a, kids, addEventListener() {}, append(...k) { this.kids.push(...k); }, focus() {} }),
  tabCore: { idb: () => ({ put: async (k, v) => { idb.set(k, v); }, get: async (k) => idb.get(k), del: async (k) => { idb.delete(k); } }) } });
beforeEach(() => { full = false; T.reset(); said.length = 0; idb.clear(); });

test('başka tarayıcı sekmesinde eklenen şablon silinmez, kimliği ikinci şablona verilmez; varsayılanı görünür', async () => {
  // öbür sekme: aynı depoya kendi şablonunu yazdı
  kv.set(KEY, JSON.stringify({ items: [{ id: 't1', name: 'oteki.dxf', path: null }], def: 't1' })); idb.set('template:t1', 'oteki');
  assert.equal(getSysvar('QNEWTEMPLATE'), 'oteki.dxf');
  const id = await T.remember({ name: 'bu.dxf', data: 'bu' });
  assert.notEqual(id, 't1'); assert.equal(idb.get('template:t1'), 'oteki');
  assert.deepEqual(saved().items.map((x) => x.name).sort(), ['bu.dxf', 'oteki.dxf']); assert.equal(saved().def, 't1');
});

test('yazılamayan liste bellekte kalır; depo açılınca tamamı yazılır', async () => {
  await T.remember({ name: 'a.dxf', data: 'a' }); full = true;
  await T.remember({ name: 'b.dxf', data: 'b' }); full = false;
  await T.remember({ name: 'c.dxf', data: 'c' });
  assert.deepEqual(saved().items.map((x) => x.name), ['c.dxf', 'b.dxf', 'a.dxf']);
});

test('SAVETEMPLATE: yazılamayanlar son iletide de söylenir (ileti kutusu tektir)', async () => {
  const run = async (lost, changed) => {
    said.length = 0;
    app.fileOps.saver = { exportCopy: async (id, o) => { o.done({ name: o.name }, { data: 'x', lost, changed }); return true; } };
    const host = (await import('../src/ext-api.js')).getHost();
    host.openDlg = (build) => new Promise((resolve) => { const f = host.h('form'); build(f, resolve, () => {}); resolve({ name: 'antet', fmt: 'dxf2004', def: false }); });
    registry.actions.savetemplate();
    await new Promise((r) => setTimeout(r, 20));
    return said.at(-1);
  };
  const [m, err] = await run(['Yazılmayan nesneler: BODY×1'], ['Atılan uzantı sözlüğü: 2']);
  assert.match(m, /antet\.dxf/); assert.match(m, /BODY×1; Atılan uzantı sözlüğü: 2\.$/); assert.equal(err, true);
  const [ok, e2] = await run([], []); assert.match(ok, /listesine eklendi\.$/); assert.equal(e2, false);
});

test('şablondan yeni çizim: oluşturma tarihi ve düzenleme süresi şablonunki değildir; dosyada da', () => {
  const OLD = '2451545.5000000000', now = new Date(2026, 5, 1, 12, 0, 0).getTime();
  const age = (s) => s.replace(/(\$TDU?CREATE\r\n 40\r\n)[^\r\n]*/g, '$1' + OLD).replace(/(\$TDINDWG\r\n 40\r\n)[^\r\n]*/, '$17.0');
  const src = age(writeDxf2004(fixtureDoc(), { version: 'AC1032' }));
  assert.equal(timeOf(open(src)).created, new Date(2000, 0, 1, 12).getTime(), 'açılan dosyanın kendi tarihi korunur');
  for (const [version, mode] of [['AC1032', 'patch'], ['AC1018', 'full']]) {
    const d = open(src); registry.restartTime(d, now);
    assert.equal(timeOf(d).created, now); assert.equal(timeOf(d).acc, 0); assert.equal(timeOf(d).updated, null);
    const t = writeDxf2004(d, { version }); if (mode === 'patch') assert.equal(lastPatchReport.mode, 'patch');
    assert.deepEqual(checkDxf(new TextEncoder().encode(t)).errors, []); assert.ok(!t.includes(OLD), version);
    const q = timeOf(open(t)); assert.ok(Math.abs(q.created - now) < 1000, version); assert.equal(q.acc, 0);
    assert.ok(Math.abs(+/\$TDCREATE\r\n 40\r\n([^\r\n]*)/.exec(t)[1] - julian(now)) < 1e-6);
  }
  assert.match(fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /doc\._srcDxf = doc\._srcSnap = null; EXT\.restartTime\?\.\(doc\);/);
});
