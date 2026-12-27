// Alanlarda, istemlerde ve pano / dışa aktarım metinlerinde sayı arayüz dilinin biçimindedir (pro-dil 2, 3, 4, 13)
import test from 'node:test';
import assert from 'node:assert/strict';
import { kur, dugme, alan, yaz } from './_bosdeger.js';
import { setLang, parseNum, addCatalog } from '../src/i18n.js';
import { fmtNum, makeSpec, readInput } from '../src/prompt.js';

addCatalog('en', { x: 'x' }); addCatalog('de', { x: 'x' });
const dilde = async (l, fn) => { setLang(l, { persist: false }); try { return await fn(); } finally { setLang('tr', { persist: false }); } };

test('SCALELISTEDIT: 33.333 ölçeği yeniden seçilip güncellenince aynı kalır', async () => {
  const { scaleListDialog } = await import('../src/ext/scalelist.js');
  for (const l of ['en', 'tr', 'de']) await dilde(l, async () => {
    for (const drawing of [33.333, 1234567, 2.54]) {
      const H = kur(); H.modelDoc._scaleList = [{ name: 'A', paper: 1, drawing }, { name: '1:50', paper: 1, drawing: 50 }];
      scaleListDialog(H);
      const box = H.form.querySelector('select');
      yaz(box, '1'); yaz(box, '0');
      assert.equal(parseNum(alan(H.form, /Çizim birimi/).value), drawing, `${l} ${drawing}`);
      yaz(alan(H.form, /Ad/), 'Detay', 'input');
      dugme(H.form, /Güncelle/).fire('click'); dugme(H.form, /Tamam/).fire('click');
      assert.deepEqual(H.modelDoc._scaleList[0], { name: 'Detay', paper: 1, drawing }, l);
    }
  });
});

test('istemdeki varsayılan arayüz dilinde, gruplamasız; aynen yazılınca aynı değer', async () => {
  const want = { en: ['1250', '1250.5', '-0.25'], tr: ['1250', '1250,5', '-0,25'], de: ['1250', '1250,5', '-0,25'] };
  for (const l of Object.keys(want)) await dilde(l, () => {
    [1250, 1250.5, -0.25].forEach((v, i) => {
      const s = fmtNum(v);
      assert.equal(s, want[l][i], l);
      assert.equal(readInput({ inputKind: 'real' }, s).value, v, l);
      assert.ok(makeSpec('x', { default: v }).text.includes(`<${s}>`), l);
    });
  });
});

test('SNAP / GRID istemi ve HPGAPTOL değeri', async () => {
  const { registry } = await import('../src/ext-api.js');
  await import('../src/ext/draftaids.js');
  const { sysvarText } = await import('../src/ext/gaptol.js');
  const asked = [];
  const ed = { ask: async (_, p) => { asked.push(p); return null; }, snapUnit: [1250.5, 1250.5], doc: {}, app: {} };
  await dilde('en', async () => { await registry.actions.snapcmd(ed); });
  assert.match(asked[0], /<1250\.5>/);
  assert.equal(typeof sysvarText, 'function');
});
