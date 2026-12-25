// Çizim pencereleri: boş açı, boş ölçü ve boş ad 0 / varsayılan sayılmaz (sahte DOM)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, dugme, alan, bekle, anaPencere, h } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { makeVisibilityBlock, SYMBOLS } from '../src/symbols.js';
import * as blockCore from '../src/block/core.js';
import { namedPageSetups } from '../src/plot/pagesetup.js';
import { plotDialog } from '../src/ext/plot.js';
import { storeyDialog } from '../src/ext/ifc.js';
import { t } from '../src/i18n.js';
import { hatchDialog } from '../src/ext/hatch2.js';
import '../src/ext/arrays.js';
import '../src/ext/textltype.js';

const LINE = { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } };
const uyari = (H, re) => assert.ok(H.toasts.some(([m, e]) => e && re.test(m)), JSON.stringify(H.toasts));

test('ARRAYRECTDLG: boş açı 0° olmaz, dizi oluşturulmaz; 0 yazılabilir', async () => {
  const doc = new CadDocument(), H = kur({ doc }), ids = doc.addEntities('t', [structuredClone(LINE)]);
  H.editor.sel.add(ids[0]); H.app.prompt = () => {}; H.editor.tool = null;
  registry.actions.arrayrectdlg(H.editor); await bekle();
  const a = alan(H.form, /açısı/i);
  yaz(a, '', 'input'); assert.match(H.form.textContent, /girilmedi/);
  dugme(H.form, /^Oluştur$/).click(); assert.equal(H.kapandi, false); uyari(H, /girilmedi.*açı/i);
  yaz(a, '0', 'input'); assert.doesNotMatch(H.form.textContent, /girilmedi/);
  dugme(H.form, /^Oluştur$/).click(); assert.equal(H.kapandi, true); await bekle();
});

function dinBlok() {
  const doc = new CadDocument(), H = kur({ doc });
  for (const n of ['A', 'B']) doc.blocks.set(n, { name: n, basePoint: { x: 0, y: 0, z: 0 }, entities: [structuredClone(LINE)] });
  const ac = anaPencere('dynBlockDialog', { app: H.app, openDlg: H.openDlg, doc, h, t, toast: H.toast, SYMBOLS, makeVisibilityBlock, editor: H.editor, ...blockCore });
  ac(); for (const c of H.form.querySelectorAll('input').filter((x) => x.getAttribute('type') === 'checkbox')) c.checked = true;
  return { doc, H, ad: alan(H.form, /Blok adı/), tamam: () => dugme(H.form, /Oluştur/).click() };
}
test('Dinamik blok: boş, boşluklu ya da yasak adla blok oluşmaz; harf farkı aynı ad sayılır; kenar boşluğu kırpılır', () => {
  const { doc, H, ad, tamam } = dinBlok();
  for (const v of ['', '   ', 'a|b', 'a']) { ad.value = v; H.toasts.length = 0; tamam(); assert.equal(doc.blocks.size, 2, JSON.stringify(v)); assert.ok(H.toasts.some(([, e]) => e)); assert.equal(H.kapandi, false); }
  ad.value = '  YENI '; tamam(); assert.ok(doc.blocks.has('YENI')); assert.equal(H.app.activeSymbol, 'YENI');
});
test('Ölçü stili: boş hane / katsayı 0 olarak kaydedilmez; boş yazı yüksekliği "otomatik"tir', () => {
  const doc = new CadDocument(), H = kur({ doc }); let kayit = 0;
  const ac = anaPencere('dimStyleDialog', { app: H.app, openDlg: H.openDlg, doc, h, t, toast: H.toast, editor: H.editor, savePrefs: () => { kayit++; } });
  ac(); yaz(alan(H.form, /DIMLFAC/), '', 'input'); dugme(H.form, /^Kaydet$/).click();
  assert.equal(kayit, 0); assert.equal(H.app.dimStyle, undefined); uyari(H, /Ölçek katsayısı/);
  yaz(alan(H.form, /DIMLFAC/), '0.001', 'input'); yaz(alan(H.form, /Yazı yüksekliği/), '', 'input'); yaz(alan(H.form, /doğrusal/), '0', 'input'); dugme(H.form, /^Kaydet$/).click();
  assert.equal(H.app.dimStyle.lfac, 0.001); assert.equal(H.app.dimStyle.prec, 0); assert.equal(H.app.dimStyle.txt, 0);
});
test('Sayı sorma: boş değer 0 olarak dönmez', () => {
  const H = kur(); const ac = anaPencere('askNumber', { app: H.app, openDlg: H.openDlg, h, t, toast: H.toast });
  ac('x', 5); H.form.querySelector('input').value = ''; dugme(H.form, /Tamam/).click();
  assert.equal(H.kapandi, false); uyari(H, /değer girin/);
  H.form.querySelector('input').value = '0'; dugme(H.form, /Tamam/).click(); assert.equal(H.sonuc, 0);
});

test('PLOT: boş özel kâğıt ölçüsü A3 olmaz; kaydetme ve yazdırma ölçü girilene kadar durur', async () => {
  const doc = new CadDocument(); doc.addEntities('t', [structuredClone(LINE)]);
  const H = kur({ doc }); let sonuc = null;
  plotDialog(H, { mode: 'setup', onResult: (s) => { sonuc = s; } }); await bekle();
  const f = H.form, kagit = f.querySelectorAll('select').find((s) => s.options.some((o) => o.value === 'CUSTOM'));
  yaz(kagit, 'CUSTOM'); const [gen, yuk] = f.querySelectorAll('input').filter((x) => x.max === '50000');
  yaz(gen, '800'); yaz(yuk, '');
  assert.equal(kagit.value, 'CUSTOM'); assert.equal(gen.parentNode.style.display, 'inline-flex'); assert.match(f.textContent, /Özel kâğıt.*yükseklik/);
  dugme(f, /^Tamam$/).click(); assert.equal(H.kapandi, false); assert.equal(sonuc, null); uyari(H, /Özel kâğıt/);
  dugme(f, /Önizleme/).click(); assert.equal(H.kapandi, false);
  dugme(f, /^Ekle…$/).click(); dugme(f, /^Ekle…$/).click(); assert.equal(namedPageSetups(doc).length, 0);
  yaz(yuk, '600'); dugme(f, /^Tamam$/).click(); assert.equal(sonuc.paper, 'CUSTOM'); assert.deepEqual(sonuc.custom, [800, 600]);
});
test('PLOT: boş sığdırma payı ve kaydırma 0 olmaz, eski değer kalır', async () => {
  const doc = new CadDocument(); doc.addEntities('t', [structuredClone(LINE)]);
  const H = kur({ doc }); let sonuc = null;
  plotDialog(H, { mode: 'setup', onResult: (s) => { sonuc = s; } }); await bekle();
  const pay = alan(H.form, /Sığdırma payı/), v = +pay.value; assert.ok(v > 0);
  yaz(pay, ''); dugme(H.form, /^Tamam$/).click(); assert.ok(Math.abs(sonuc.fitPad - v / 100) < 1e-9);
});

test('IFC kat kesiti: boş kesit yüksekliği 0 m olmaz', () => {
  const H = kur(); storeyDialog({ name: 'x', place: { k: 1 }, imported: [], summary: { schema: 'IFC4', units: { found: true }, counts: {}, storeys: [{ gid: 'k', name: 'Zemin', longName: '', elevation: 0, nElements: 1, nSpaces: 0 }] } }, H).catch?.(() => {});
  const z = alan(H.form, /Kesit yüksekliği/);
  yaz(z, ''); dugme(H.form, /Kesiti çiz/).click(); assert.equal(H.kapandi, false); uyari(H, /değer girin/);
  yaz(z, '0'); dugme(H.form, /Kesiti çiz/).click(); assert.equal(H.sonuc.h, 0);
});
test('STYLE: boş eğiklik ve genişlik stilin değerini sıfırlamaz', async () => {
  const doc = new CadDocument(); doc.textStyles.set('EGIK', { name: 'EGIK', font: 'romans.shx', widthFactor: 0.8, obliqueAngle: 15 * Math.PI / 180, fixedHeight: 3, vertical: false });
  const H = kur({ doc }); H.doc.commit = (l, c, o) => { H.commit = o; };
  registry.actions.textstyle(H.editor); await bekle();
  const tr = H.form.querySelectorAll('tr').find((x) => /EGIK/.test(x.textContent)), [, , fh, wf, ob] = [0, 0, ...tr.querySelectorAll('input').filter((x) => x.getAttribute('type') === 'number')];
  yaz(ob, ''); yaz(wf, ''); yaz(fh, '4'); dugme(H.form, /Uygula/).click(); await bekle();
  const s = doc.textStyles.get('EGIK'); assert.ok(Math.abs(s.obliqueAngle - 15 * Math.PI / 180) < 1e-9); assert.equal(s.widthFactor, 0.8); assert.equal(s.fixedHeight, 4);
});
test('HATCH: boş açı / ölçek ile tarama oluşturulmaz; gizli alanlar sorulmaz; 0 yazılabilir', () => {
  const H = kur(); hatchDialog({ kind: 'pattern', patternName: 'ANSI31', angle: 30, scale: 2 });
  yaz(alan(H.form, /^Açı/), '', 'input'); dugme(H.form, /^Tamam$/).click(); assert.equal(H.kapandi, false); uyari(H, /Değer girilmedi: Açı/);
  yaz(alan(H.form, /^Açı/), '0', 'input'); dugme(H.form, /^Tamam$/).click(); assert.equal(H.sonuc.angle, 0); assert.equal(H.sonuc.scale, 2);
});
