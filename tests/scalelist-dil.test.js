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

test('SCALELISTEDIT ve ölçek seçici: orandan türetilmiş ad arayüz dilinin ayırıcısıyla görünür, saklanan ad değişmez', async () => {
  const H = kur(), { scaleListDialog, scalePicker } = await import('../src/ext/scalelist.js');
  const click = (b) => b.onclick?.() ?? b.fire('click');
  try {
    for (const [lang, shown] of [['en', '1:33.333'], ['ja', '1:33.333'], ['tr', '1:33,333'], ['de', '1:33,333']]) for (const stored of ['1:33,333', '1:33.333']) {
      setLang(lang, { persist: false });
      H.modelDoc._scaleList = [{ name: stored, paper: 1, drawing: 33.333 }, { name: 'Detay 1,5', paper: 1, drawing: 1.5 }];
      scaleListDialog(H);
      const o = H.form.querySelectorAll('option').map((x) => x.textContent);
      assert.ok(o[0].startsWith(shown + ' '), `${lang} ${o[0]}`); assert.ok(o[1].startsWith('Detay 1,5 '), 'elle verilen ad');
      assert.equal(H.form.querySelectorAll('input')[0].value, shown);
      click(H.form.querySelectorAll('button')[4]); assert.equal(H.form.querySelectorAll('option').length, 2, 'aynı ölçek ikinci kez eklenmez');
      click(H.form.querySelectorAll('button')[5]); click(H.form.querySelectorAll('button').at(-1));
      assert.equal(H.modelDoc._scaleList[0].name, stored);
      assert.equal(scalePicker(H, { N: 33.333 }).el.querySelectorAll('option')[0].textContent, shown);
    }
  } finally { setLang('tr', { persist: false }); }
});
