// Onaylı sürümler: silme / ad değişikliği koruması, "Rev X" adı doluysa sorulması, .vcad'in taşıdığı ad ve onay
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, dugme, bekle, El } from './_bosdeger.js';
import { memoryStore } from '../src/histstore.js';
import { CadDocument } from '../src/document.js';
import { saveVersion, listVersions, deleteVersion, renameVersion, clearVersions, setApproval, freeVersionName } from '../src/versions.js';
import { ensureUid } from '../src/uid.js';
import { decodeVcad } from '../src/vcadfile.js';
import { fileVersionText } from '../src/ext/journal.js';
import { registry } from '../src/ext-api.js';
import { _revisionDialog, _setVersionStore, versionStore } from '../src/ext/eplanrules.js';

const bekleKi = async (f) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 5)); } assert.fail('zaman aşımı: ' + f); };

test('onaylı sürüm silinmez, adı değişmez; onay kaldırılınca açılır', async () => {
  const s = memoryStore(), d = new CadDocument(), n = d.toNative();
  const m = await saveVersion(s, n, { name: 'Rev A', docKey: 'k', approved: 'Müşteri', now: 5 }), t = await saveVersion(s, n, { name: 'taslak', docKey: 'k' });
  assert.deepEqual(m.approved, { by: 'Müşteri', t: 5 }); assert.equal(t.approved, undefined);
  await assert.rejects(deleteVersion(s, m.id), /onaylı sürüm/); await assert.rejects(renameVersion(s, m.id, 'B'), /onaylı sürüm/);
  assert.equal(await clearVersions(s, 'k'), 1); assert.deepEqual((await listVersions(s)).map((x) => x.name), ['Rev A']);
  await assert.rejects(setApproval(s, m.id, ' '), /boş olamaz/);
  await setApproval(s, m.id, null); await renameVersion(s, m.id, 'B'); await deleteVersion(s, m.id);
  assert.equal(s.size('versions'), 0);
});

test('dolu ad için öneri', () => assert.equal(freeVersionName([{ name: 'rev a' }, { name: 'Rev A (2)' }], 'Rev A'), 'Rev A (3)'));

test('REVIZYON: "Rev A" doluysa ad sorulur; sessizce "Sürüm N" olmaz, vazgeçilirse kaydedilmediği söylenir', async () => {
  _setVersionStore(memoryStore());
  const doc = new CadDocument(), H = kur({ doc }), s = await versionStore();
  H.app.fileName = 'a.vcad'; await saveVersion(s, doc.toNative(), { name: 'Rev 0', docKey: ensureUid(doc), now: 1 });
  const tamamla = async (onay) => {
    const eski = H.form, p = _revisionDialog(); await bekleKi(() => H.form && H.form !== eski && /Revizyon tamamla/.test(H.form.textContent)); await bekle();
    const L = H.form.querySelectorAll('label'), giris = (ad) => L.find((x) => x.textContent === ad).querySelector('input');
    yaz(giris('Rev.'), 'A'); yaz(giris('Onay'), onay); L.find((x) => /PDF/.test(x.textContent)).querySelector('input').checked = false;
    dugme(H.form, /Revizyonu tamamla/).click();
    return p;
  };
  await tamamla('Müşteri');
  assert.deepEqual((await listVersions(s)).map((m) => [m.name, m.approved?.by]), [['Rev A', 'Müşteri'], ['Rev 0', undefined]]);
  doc.undo(); // revizyon geri alındı, kaydettiği sürüm duruyor
  let p = tamamla(''); await bekleKi(() => /Aynı adlı sürüm var/.test(H.form?.textContent));
  assert.match(H.form.textContent, /Onaylı: Müşteri/);
  const ad = H.form.querySelector('input'); assert.equal(ad.value, 'Rev A (2)');
  ad.value = 'Rev A'; dugme(H.form, /^Kaydet$/).click(); assert.match(H.toasts.at(-1)[0], /zaten var/);
  ad.value = 'Rev A düzeltme'; dugme(H.form, /^Kaydet$/).click(); await p;
  assert.deepEqual((await listVersions(s)).map((m) => m.name).sort(), ['Rev 0', 'Rev A', 'Rev A düzeltme']);
  doc.undo();
  H.form = null; p = tamamla(''); await bekleKi(() => /Aynı adlı sürüm var/.test(H.form?.textContent));
  dugme(H.form, /Sürümü kaydetmeden bitir/).click(); await p;
  assert.equal((await listVersions(s)).length, 3); assert.ok(H.toasts.some(([m, e]) => e && /sürüm kaydedilmedi/.test(m)));
});

test('Geçmiş: onayla → Ad / Sil kalkar; .vcad ad ve onayla çıkar; yeniden kaydedilen dosya onaylı sayılmaz; onay açıkça kaldırılır', async () => {
  const doc = new CadDocument(), H = kur({ doc }), el = new El('div'), tab = registry.tabs.find((x) => x.key === 'gecmis');
  document.body.append(el); H.app.fileName = 'a.vcad';
  const ciz = async (re) => { tab.render(el); await bekleKi(() => re.test(el.textContent)); };
  await ciz(/Henüz sürüm yok/);
  el.querySelector('input').value = 'Rev A'; dugme(el, /Sürüm kaydet/).click(); await bekleKi(() => H.toasts.some(([m]) => /Sürüm kaydedildi/.test(m)));
  await ciz(/Rev A/);
  dugme(el, /^Sürümü onayla$/).click(); await bekleKi(() => H.form && /Sürümü onayla/.test(H.form?.textContent));
  yaz(H.form.querySelector('input'), 'Müşteri'); dugme(H.form, /^Sürümü onayla$/).click();
  await bekleKi(() => /Onaylı: Müşteri/.test(el.textContent));
  const ad = () => el.querySelectorAll('button').map((b) => b.textContent); assert.ok(!ad().includes('Sil') && !ad().includes('Ad'));
  dugme(el, /^\.vcad$/).click(); await bekleKi(() => H.files.length);
  const data = H.files[0][1], o = decodeVcad(typeof data === 'string' ? data : new Uint8Array(data)).obj;
  assert.equal(o.docExt.version.name, 'Rev A'); assert.equal(o.docExt.version.approved.by, 'Müşteri');
  const d2 = new CadDocument(); d2.loadNative(o, 'b.vcad');
  assert.match(fileVersionText(d2.vcVersion), /onaylı sürüm: "Rev A" \(onay: Müşteri/);
  const d3 = new CadDocument(); d3.loadNative(JSON.parse(JSON.stringify(d2.toNative())), 'b.vcad');
  assert.match(fileVersionText(d3.vcVersion), /onaylı "Rev A" sürümünden türetildi/);
  H.onay = false; dugme(el, /Onayı kaldır/).click(); await bekle(); assert.match(el.textContent, /Onaylı: Müşteri/);
  H.onay = true; dugme(el, /Onayı kaldır/).click(); await bekleKi(() => ad().includes('Sil'));
});

test('sürümden çıkan .vcad açılınca ad ve onay iletide yazılır; aynı pencerede sonra açılan sürümsüz dosyada kalmaz', async () => {
  const doc = new CadDocument(), H = kur({ doc, extra: { onActiveDoc: (fn) => doc.on((k) => fn(k, undefined, doc)) } }); await bekle();
  const n = JSON.parse(JSON.stringify(new CadDocument().toNative())), v = { name: 'Rev A', t: 1000, approved: { by: 'Müşteri', t: 2000 } };
  doc.loadNative({ ...n, docExt: { ...n.docExt, version: v } }, 'a.vcad');
  assert.ok(H.toasts.some(([m]) => /onaylı sürüm: "Rev A" \(onay: Müşteri/.test(m)));
  doc.loadNative(n, 'b.vcad'); assert.equal(doc.vcVersion, null);
  doc.loadNative({ ...n, docExt: { version: v } }, 'a.vcad'); doc.emit('load'); assert.equal(doc.vcVersion, null, 'DXF / DWG açılışı: yükleme kancası çalışmaz');
});
