// Geçerli yazı stili (TEXTSTYLE): yeni yazılar, DXF başlığı, .vcad, silme koruması
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { reopen } from './_dimrt.mjs';
import '../src/ext/dxfcompat.js';
import '../src/ext/textltype.js';
import { SYSVARS } from '../src/sysvars.js';
import { currentTextStyle, textFromStyle } from '../src/text/curstyle.js';
import { styleUsage } from '../src/text/styleuse.js';

const make = () => {
  const doc = new CadDocument();
  doc.textStyles.set('STANDARD', { name: 'Standard', font: 'txt', widthFactor: 1 });
  doc.textStyles.set('BAŞLIK', { name: 'Başlık', font: 'romans.shx', widthFactor: 0.8, obliqueAngle: 0.2 });
  doc.textStyles.set('BOŞ', { name: 'Boş', font: 'arial.ttf', widthFactor: 1 });
  return doc;
};

test('TEXTSTYLE çizimle saklanır; yeni TEXT stilin genişlik ve eğikliğini alır; silinmiş stil Standard olur', () => {
  const doc = make(), ctx = { ctx: { doc } };
  assert.equal(currentTextStyle(doc), 'Standard');
  doc.header.TEXTSTYLE = 'BAŞLIK';
  assert.equal(SYSVARS.get('TEXTSTYLE', ctx.ctx), 'Başlık');
  assert.deepEqual(textFromStyle(doc), { styleName: 'Başlık', xScale: 0.8, obliqueAngle: 0.2 });
  doc.textStyles.delete('BAŞLIK');
  assert.equal(currentTextStyle(doc), 'Standard');
});

test('DXF: $TEXTSTYLE Türkçe adla gidip gelir', async () => {
  const doc = make();
  doc.header.TEXTSTYLE = 'Başlık';
  const d2 = await reopen(doc);
  assert.equal(currentTextStyle(d2), 'Başlık');
});

test('kullanılan, geçerli ve ölçü / MLEADER stillerinin başvurduğu yazı stili silinemez', () => {
  const doc = make();
  assert.ok(!styleUsage(doc).has('BAŞLIK'));
  doc.header.TEXTSTYLE = 'Başlık';
  assert.ok(styleUsage(doc).has('BAŞLIK'));
  doc._mlStyles = { A: { tstyle: 'Boş' } };
  assert.ok(styleUsage(doc).has('BOŞ'));
  doc._mlStyles = {}; doc.header.TEXTSTYLE = 'Standard';
  assert.ok(!styleUsage(doc).has('BOŞ'));
});
