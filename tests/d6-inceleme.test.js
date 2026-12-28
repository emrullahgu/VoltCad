// Birleşen dört dalın incelemesi: yeniden açılan özel ölçüler, dış referanstaki resmin yolu
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
// uygulamanın sırası (main.js import.meta.glob: ada göre); yükleme kancaları bu sırayla çalışır
for (const f of fs.readdirSync(new URL('../src/ext/', import.meta.url)).filter((x) => x.endsWith('.js')).sort()) await import('../src/ext/' + f);
const { cizim } = await import('./_senaryo.js');
const { reopen, dims } = await import('./_dimrt.mjs');
const { tess, I } = await import('../src/geometry.js');
const { dsState } = await import('../src/dimstyle.js');

const shown = (e, doc) => { const o = []; tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, styles: doc.textStyles, depth: 0 }, o); return o.filter((p) => p.t === 'text').map((p) => p.str).join('|'); };

test('ilişkisi kopmuş kırıklı, kırılmalı ve çerçeveli ölçü yeniden açılınca kendi değerini korur (Standard\'a dönmez)', async () => {
  const P = (x, y) => ({ x, y, z: 0 });
  for (const named of [false, true]) for (const [ad, ek] of [['jog', null], ['kırılma', { _brk: [{ x: 50, y: 10, r: 2 }] }], ['çerçeve', { _insp: { shape: 'round', label: 'A', rate: '100%' } }]]) {
    const c = cizim();
    if (named) dsState(c.doc).tbl.PLAN = { ...dsState(c.doc).tbl.Standard, name: 'PLAN', DIMLFAC: 0.1, DIMTXT: 3, DIMASZ: 3 };
    if (named) c.doc._dimStyles.cur = 'PLAN';
    if (ek) c.go('DLI', '0,0', '200,0', '0,10'); else c.go('C', '0,0', '20', 'DIMJOGGED', [20, 0], '10,0', '40,0', '30,10');
    const id = c.doc.order.find((i) => c.doc.items.get(i).e.type === 'DIMENSION');
    c.ed.sel.clear(); c.ed.sel.add(id);
    if (!named) c.go('DOV', 'DIMLFAC', '0.1', '');
    c.doc.modifyIds('x', [id], (e) => { delete e._dassoc; if (ek) Object.assign(e, structuredClone(ek)); });
    const e0 = dims(c.doc)[0], was = shown(e0, c.doc);
    assert.match(was, ek ? /20/ : /R2$/);
    const d = await reopen(c.doc), e = dims(d)[0];
    assert.equal(shown(e, d), was, `${ad} ${named}`); assert.equal(e._dimTxt, e0._dimTxt, `${ad} ${named}`);
    const d2 = await reopen(d); assert.equal(shown(dims(d2)[0], d2), was, `${ad} ${named} ikinci tur`);
  }
});
