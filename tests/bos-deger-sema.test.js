// Şema / PLC: boş başlangıç numarası, boş yedek ve boş yuva 0 sayılmaz (sahte DOM, gerçek pencere kodu)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, dugme, alan, bekle } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { addStation, addCard, emptyModel } from '../src/plc.js';
import { makeProject } from './schemnet-fixture.js';
import '../src/ext/schemnet.js';
import '../src/ext/refdes.js';
import '../src/ext/plc.js';

const uyari = (H, re) => assert.ok(H.toasts.some(([m, e]) => e && re.test(m)), JSON.stringify(H.toasts));
const sema = () => { const p = makeProject(), md = p.md || p.doc || p.model || p; return kur({ doc: md }); };

test('KLEMENS: boş başlangıç numarası 0 olmaz; değer istenir, pencere açık kalır; 0 yazılabilir', async () => {
  const H = sema(); registry.actions.schemTerminals(H.editor); await bekle();
  const start = H.form.querySelectorAll('input').find((x) => x.getAttribute('value') === '1');
  yaz(start, ''); dugme(H.form, /Diziyi numarala/).click(); await bekle();
  assert.equal(H.kapandi, false); assert.equal(H.sonuc, undefined); uyari(H, /Başlangıç numarasını girin/);
  yaz(start, '0'); dugme(H.form, /Diziyi numarala/).click(); assert.equal(H.sonuc.start, 0);
});
test('TELNUM: boş başlangıç numarası 0 olmaz', async () => {
  const H = sema(); registry.actions.schemWireNum(H.editor); await bekle();
  const start = alan(H.form, /^Başlangıç$/), eski = H.form.textContent;
  yaz(start, ''); assert.doesNotMatch(H.form.textContent, /(^|[^\d])0 · /); dugme(H.form, /^Numarala$/).click(); await bekle();
  assert.equal(H.kapandi, false); uyari(H, /Başlangıç numarasını girin/); assert.ok(eski);
  yaz(start, '0'); dugme(H.form, /^Numarala$/).click(); assert.equal(H.sonuc.start, 0);
});
test('DTNUM: boş başlangıç numarası 0 olmaz', async () => {
  const H = sema(); registry.actions.refdesNumber(H.editor); await bekle();
  const start = alan(H.form, /^Başlangıç/), bas = () => dugme(H.form, /Numarala|Uygula/);
  yaz(start, ''); bas().click(); await bekle();
  assert.equal(H.kapandi, false); uyari(H, /Başlangıç numarasını girin/);
});
test('PLCKART: boş yedek hedefi, raf ve yuva 0 olmaz', async () => {
  const H = kur(); let m = addStation(emptyModel(), {}); m = addCard(m, m.stations[0].uid, { kind: 'DI', slot: 3 }); H.modelDoc.vcPlc = m;
  registry.actions.plcMain(H.editor); await bekle();
  const f = H.form, yedek = () => f.querySelectorAll('input').find((x) => x.getAttribute('max') === '100'), yuva = () => f.querySelectorAll('td').map((x) => x.children[0]).filter((x) => x?.tagName === 'INPUT' && /44px/.test(x.getAttribute('style')))[1];
  yaz(yedek(), ''); assert.equal(yedek().value, '10'); uyari(H, /değer girin/);
  yaz(yuva(), ''); assert.equal(yuva().value, '3');
  yaz(yuva(), '0'); assert.equal(yuva().value, '0');
});
test('IOSAYIM: boş yedek yüzdesiyle kart sayısı hesaplanmaz, CSV yazılmaz; 0 yazılabilir', async () => {
  const H = kur(); registry.actions.ioCount(H.editor); await bekle();
  const f = H.form, yedek = f.querySelectorAll('input').find((x) => x.getAttribute('max') === '500');
  yaz(yedek, '', 'input'); assert.match(f.textContent, /KONTROL EDİLEMEDİ/);
  dugme(f, /CSV kaydet/).click(); await bekle(); assert.equal(H.files.length, 0); assert.equal(H.kapandi, false);
  yaz(yedek, '0', 'input'); assert.doesNotMatch(f.textContent, /KONTROL EDİLEMEDİ/);
  dugme(f, /CSV kaydet/).click(); await bekle(); assert.equal(H.files.length, 1);
});
