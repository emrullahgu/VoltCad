// AutoLISP (setvar "DIMSCALE" …): yeni ölçülere uygulanır; rutinin eski değeri geri yazması ölçü boyunu değiştirmez
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import '../src/ext/dimstyle.js';
import { getHost, setHost } from '../src/ext-api.js';
import { dsState, effectiveStyle, propsFromStyle, normalizeStyle } from '../src/dimstyle.js';

const kur = (st) => { const S = cizim(); setHost({ ...getHost(), modelDoc: S.doc, doc: S.doc }); if (st) dsState(S.doc).tbl.Standard = normalizeStyle(st, 'Standard'); return S; };
const boy = (doc) => { const p = propsFromStyle(effectiveStyle(doc), { h0: 300 }); return [p._dimTxt, p._dimAsz]; };

test('DIMSCALE geçersiz kılma olur, stile dokunmaz; eski değer yazılınca kalkar', async () => {
  const { doc, lsp } = kur({ DIMTXT: 2.5, DIMASZ: 2, DIMSCALE: 50 });
  assert.deepEqual(boy(doc), [125, 100]);
  await lsp('(setq eski (getvar "DIMSCALE"))'); await lsp('(setvar "DIMSCALE" 100)');
  assert.deepEqual(boy(doc), [250, 200]); assert.equal(dsState(doc).tbl.Standard.DIMSCALE, 50);
  assert.equal(await lsp('(getvar "DIMSCALE")'), 100);
  await lsp('(setvar "DIMSCALE" eski)'); assert.deepEqual(boy(doc), [125, 100]); assert.deepEqual(dsState(doc).ovr, {});
  await lsp('(setvar "DIMTXT" 3)'); assert.deepEqual(boy(doc), [150, 100]);
});

test('otomatik yazı boylu stilde kaydet / geri yükle ölçüyü küçültmez', async () => {
  const { doc, lsp } = kur({}), ilk = boy(doc); assert.deepEqual(ilk, [300, 300]);
  await lsp('(setq a (getvar "DIMTXT") b (getvar "DIMASZ") c (getvar "DIMSCALE"))');
  await lsp('(setvar "DIMTXT" 5)'); assert.deepEqual(boy(doc), [5, 5]);
  await lsp('(progn (setvar "DIMTXT" a) (setvar "DIMASZ" b) (setvar "DIMSCALE" c))');
  assert.deepEqual(boy(doc), ilk); assert.deepEqual(dsState(doc).ovr, {});
});

test('ölçü stili tablosu kurulmamış çizimde tablo kendiliğinden kurulmaz, değer oturumda okunur', async () => {
  const { doc, lsp } = kur(null); await lsp('(setvar "DIMSCALE" 20)');
  assert.equal(await lsp('(getvar "DIMSCALE")'), 20); assert.equal(doc._dimStyles, undefined);
});
