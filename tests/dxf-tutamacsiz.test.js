// Tutamaçsız (5 grubu olmayan) ya da yinelenen tutamaçlı varlık kaydı: kaynak yaması nesneyi kaydıyla eşleştirir (src/dxf/givehandles.js).
// Öncesinde her kayıtta ikizleniyor, silinen nesne yeniden açılınca geri geliyordu.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import * as PW from '../src/dxf/patchwriter.js';
import { CadDocument } from '../src/document.js';
import { giveHandles } from '../src/dxf/givehandles.js';
import { parseSource, groupEntities, sectionOf } from '../src/dxf/sourcedoc.js';
import { audit } from './fixtures/uyum3.mjs';

const env = await createEnv();
const bytes = (t) => new TextEncoder().encode(t);
const open = (t) => openDocument(env, 'k.dxf', bytes(t)).doc;
const P = (x, y) => ({ x, y, z: 0 });
const line = (y) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(0, y), endPoint: P(10, y) });
const save = (d) => { const t = writeDxf2004(d); assert.equal(PW.lastPatchReport.mode, 'patch'); return t; };
const ys = (d) => [...d.items.values()].map((i) => i.e.startPoint.y).sort();
const drop5 = (t, type) => t.replace(new RegExp(`(\\n  0\\r?\\n${type}\\r?\\n)  5\\r?\\n[0-9A-F]+\\r?\\n`, 'g'), '$1');
const BASE = (() => { const d = new CadDocument(); d.addEntities('x', [line(0), line(5)]); return writeDxf2004(d); })();

for (const [ad, eol] of [['CRLF', '\r\n'], ['LF', '\n']]) test(`tutamaçsız LINE: kayıtta çoğalmaz, silinince geri gelmez, düzenlenince kendi kaydı değişir (${ad})`, () => {
  const src = drop5(BASE, 'LINE').replace(/\r\n/g, eol);
  assert.ok(!/\nLINE\r?\n  5\r?\n/.test(src));
  const d = open(src);
  assert.deepEqual(ys(d), [0, 5]);
  const t = save(d);
  assert.deepEqual(ys(open(t)), [0, 5]);
  assert.deepEqual(audit(t, []), []);
  // dosyanın kalanı bayt bayt aynı: yalnız iki tutamaç grubu eklendi
  assert.equal(drop5(t, 'LINE').replace(/\$HANDSEED\r?\n  5\r?\n\w+/, ''), src.replace(/\r?\n/g, eol).replace(/\$HANDSEED\r?\n  5\r?\n\w+/, ''));
  const e = open(src); e.deleteIds('x', [...e.items.values()].filter((i) => i.e.startPoint.y === 5).map((i) => i.id));
  assert.deepEqual(ys(open(save(e))), [0]);
  const m = open(src), it = [...m.items.values()].find((i) => i.e.startPoint.y === 5);
  m.commit('m', [{ id: it.id, before: it.e, after: { ...it.e, startPoint: P(0, 7) } }]);
  assert.deepEqual(ys(open(save(m))), [0, 7]);
});

test('aynı tutamacı taşıyan iki varlık: ikincisi yeni tutamaç alır, kayıtta çoğalmaz', () => {
  const h = [...BASE.matchAll(/\nLINE\r\n  5\r\n([0-9A-F]+)/g)].map((x) => x[1]), src = BASE.replace(`LINE\r\n  5\r\n${h[1]}`, `LINE\r\n  5\r\n${h[0]}`);
  const t = save(open(src));
  assert.deepEqual(ys(open(t)), [0, 5]);
  const e = open(src); e.deleteIds('x', [...e.items.values()].filter((i) => i.e.startPoint.y === 5).map((i) => i.id));
  assert.deepEqual(ys(open(save(e))), [0]);
});

test('gerçek çizimde bütün varlık kayıtları tutamaçsız: nesne sayıları korunur (blok içi, öznitelik, çoklu çizgi köşesi)', () => {
  const src = fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url), 'latin1').replace(/[^\x00-\x7f]/g, 'x');
  const cut = drop5(src, '(?:LINE|CIRCLE|INSERT|ATTRIB|VERTEX|SEQEND|POLYLINE|LWPOLYLINE|MTEXT|TEXT)');
  const count = (t) => { const S = parseSource(t), o = {}; for (const n of ['ENTITIES', 'BLOCKS']) { const s = sectionOf(S, n); for (const g of groupEntities(S, s.a + 1, s.b)) { const k = n + S.recs[g[0]].type + g.length; o[k] = (o[k] || 0) + 1; } } return o; };
  const d = open(cut), t = save(d);
  assert.deepEqual(count(t), count(src));
  assert.equal(open(t).items.size, d.items.size);
});

test('giveHandles: sağlam dosyada baytlar aynen; geçersiz tutamaç (0) yerinde düzelir', () => {
  const u = bytes(BASE); assert.equal(giveHandles(u), u);
  const h = /\nLINE\r\n  5\r\n([0-9A-F]+)/.exec(BASE)[1], z = new TextDecoder().decode(giveHandles(bytes(BASE.replace(`LINE\r\n  5\r\n${h}`, 'LINE\r\n  5\r\n0'))));
  assert.equal(z.length, BASE.length); assert.ok(!/LINE\r\n  5\r\n0\r/.test(z));
});
