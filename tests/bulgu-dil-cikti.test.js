// Şema değerleri, tablo paftası başlığı, pencere sayıları ve parametre hataları dile göre (pro-dil 10, 12, 13, 14)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { kur, dugme, bekle } from './_bosdeger.js';
import { setLang, setOutLang, addCatalog } from '../src/i18n.js';
import { circuitValues } from '../src/schemgen.js';
import { evaluate, parseExpr } from '../src/params.js';
import { formatBytes } from '../src/undomem.js';

const langs = fs.readdirSync('src/locales').filter((l) => !l.endsWith('.js'));
for (const l of langs) for (const f of fs.readdirSync(`src/locales/${l}`)) if (f.endsWith('.json') && f[0] !== '_') addCatalog(l, JSON.parse(fs.readFileSync(`src/locales/${l}/${f}`, 'utf8')));
const dilde = (ui, out, fn) => { setLang(ui, { persist: false }); setOutLang(out); try { return fn(); } finally { setLang('tr', { persist: false }); setOutLang(null); } };

test('SEMAURET: güç ve akım çıktı dilinin ondalığıyla', () => {
  const v = () => { const { P, IN } = circuitValues({ panel: 'P', no: '1', pKw: 5.5, inA: 12.5 }); return [P, IN]; };
  assert.deepEqual(dilde('tr', 'en', v), ['5.5 kW', '12.5 A']);
  assert.deepEqual(dilde('en', 'tr', v), ['5,5 kW', '12,5 A']);
  assert.equal(dilde('en', 'en', () => circuitValues({ pKw: 1250 }).P), '1250 kW');
});

test('XLSXAL: sayfa adı çıktı dilinde büyütülür', async () => {
  const H = kur();
  const { importTableFlow } = await import('../src/ext/reports.js');
  const title = async (out) => {
    setOutLang(out);
    try {
      H.modelDoc.layouts = [];
      importTableFlow({ name: 'Lighting list.csv', data: new TextEncoder().encode(['Id;Info;W;L', '1;x;2;3'].join(String.fromCharCode(10))) });
      dugme(H.form, /Rapor paftası/).fire('click');
      await bekle();
      return JSON.stringify([H.modelDoc.layouts, H.toasts]);
    } finally { setOutLang(null); }
  };
  assert.match(await title('en'), /LIGHTING LIST/);
  assert.match(await title('tr'), /LİGHTİNG LİST/);
});

test('pencerelerde sabit Türkçe sayı biçimi yok', () => {
  // actrec: betik dosyasının tarih satırı; prices-pdf: Türkçe fiyat listesi biçimi
  const ok = new Set(['src/actrec.js', 'src/prices-pdf.js', 'src/i18n.js']);
  const bad = fs.readdirSync('src', { recursive: true }).map((f) => `src/${String(f).replaceAll('\\', '/')}`).filter((f) => f.endsWith('.js') && !ok.has(f) && fs.readFileSync(f, 'utf8').includes(".toLocaleString('tr-TR'"));
  assert.deepEqual(bad, []);
  assert.equal(dilde('en', 'tr', () => formatBytes(1536)), '1.5 KB');
  assert.equal(formatBytes(1536), '1,5 KB');
});

test('PARAMETERS ifade hataları arayüz dilinde', () => {
  const err = (s) => { try { evaluate(s); } catch (e) { return e.message; } return null; };
  assert.equal(dilde('en', 'tr', () => err('foo(2)')), 'Unknown function: foo');
  assert.equal(dilde('en', 'tr', () => err('1,5')), "Extra symbol ',' (position 2)");
  assert.equal(dilde('en', 'tr', () => err('1 $ 2')), "Unexpected character '$' (position 3)");
  assert.equal(err('foo(2)'), 'Bilinmeyen fonksiyon: foo');
  for (const l of langs) for (const s of ['foo(2)', '1,5', '1 $ 2', '*2']) { const m = dilde(l, 'tr', () => err(s)); assert.ok(m && m !== err(s), `${l}: ${m}`); }
  assert.ok(parseExpr('1+2'));
});
