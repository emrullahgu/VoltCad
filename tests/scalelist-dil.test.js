import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur } from './_bosdeger.js';
import { setLang, parseNum, LANGS } from '../src/i18n.js';

test('SCALELISTEDIT: alanlar okundukları sayı biçimiyle dolar (33.333 → 33333 olmaz)', async () => {
  const H = kur();
  const { scaleListDialog } = await import('../src/ext/scalelist.js');
  try {
    for (const { code } of LANGS) for (const v of [33.333, 1.234, 0.5, 1250, 100 / 3]) {
      setLang(code, { persist: false });
      H.modelDoc._scaleList = [{ name: 'X', paper: 1, drawing: v }];
      scaleListDialog(H);
      const [, paper, draw] = H.form.querySelectorAll('input');
      assert.equal(parseNum(draw.value), v, `${code} ${draw.value}`); assert.equal(parseNum(paper.value), 1);
      const upd = H.form.querySelectorAll('button')[5]; upd.onclick?.() ?? upd.fire('click');
      const ok = H.form.querySelectorAll('button').at(-1); ok.onclick?.() ?? ok.fire('click');
      assert.equal(H.modelDoc._scaleList[0].drawing, v, `${code}: güncelle + tamam`);
    }
  } finally { setLang('tr', { persist: false }); }
});
