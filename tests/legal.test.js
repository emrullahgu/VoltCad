// Ü6.8 yasal metinler: güvenli Markdown, sürüm, kabul kaydı, açık rıza, çerez tercihi, ödeme kapısı, üretici.
// Kaynak: src/legal/markdown.js, src/legal/model.js, src/ext/legal.js, tools/build-legal.mjs, docs/legal/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderMarkdown, inline, escapeMd, plainText, splitHeadingId } from '../src/legal/markdown.js';
import {
  parseFrontMatter, parseVersion, compareVersion, needsReaccept, fillTemplate, fillOrder, orderFields, normDoc, pickDocs,
  consentItems, readiness, createAcceptanceStore, pendingFor, checkoutGate, liveReadiness, missingOrder, isIsoDate, acceptanceProof, createCookieStore,
  COOKIE_CATEGORIES, HISTORY_MAX, STATUS_DRAFT,
} from '../src/legal/model.js';
import { loadDocs, outputs, run, DEFAULT_ROOT } from '../tools/build-legal.mjs';
import { LEGAL_DOCS } from '../src/legal/texts.generated.js';
import { registry } from '../src/ext-api.js';
import { REVIEW_ALLOW, REVIEW_DENY } from '../src/review/mode.js';

const mem = () => { let v = null; return { get: () => v, set: (x) => { v = x === undefined ? null : JSON.parse(JSON.stringify(x)); } }; };
const clock = (start = Date.UTC(2027, 0, 1)) => { let n = start; return { now: () => n, tick: (ms = 1000) => { n += ms; } }; };
const doc = (o = {}) => normDoc({ id: 'kosul', title: 'Koşullar', version: '1.0.0', status: 'yururlukte', kind: 'contract', requires: ['checkout'], effective: '2027-01-01', body: 'Metin', hash: 'h1', ...o });

// ---------------------------------------------------------------- Markdown
test('markdown: ham HTML ve öznitelik kaçışlanır', () => {
  const html = renderMarkdown('# Başlık <script>alert(1)</script>\n\nMetin <img src=x onerror=alert(1)> "tırnak" & \'tek\'');
  assert.ok(!/<script|<img/i.test(html));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&quot;tırnak&quot; &amp; &#39;tek&#39;/);
});

test('markdown: bağlantı şemaları süzülür; uygulama içi kipte dış bağlantı gezinmez', () => {
  assert.ok(!inline('[x](javascript:alert(1))').includes('<a'));
  assert.equal(inline('[x](javascript:alert)'), 'x');
  assert.equal(inline('[x](data:text/html,abc)'), 'x');
  assert.equal(inline('[x](http://ornek.com)'), 'x', 'düz http bağlantı olmaz');
  assert.equal(inline('[x](https://ornek.com/a)', { linkMode: 'static' }), '<a href="https://ornek.com/a" rel="noopener noreferrer">x</a>');
  const app = inline('[KVKK](https://ornek.com/a)');
  assert.ok(!app.includes('<a '), 'uygulama içinde dış bağlantı <a> değil');
  assert.match(app, /ornek\.com\/a/);
  assert.equal(inline('[Künye](legal:kunye)'), '<a href="#" data-legal="kunye">Künye</a>');
  assert.equal(inline('[Künye](legal:kunye)', { linkMode: 'static' }), '<a href="kunye.html">Künye</a>');
  assert.equal(inline('[k](legal:../x)'), 'k', 'geçersiz belge kimliği bağlantı olmaz');
  assert.equal(inline('[e](mailto:a@b.c)', { linkMode: 'static' }), '<a href="mailto:a@b.c" rel="noopener noreferrer">e</a>');
});

test('markdown: başlık kimliği, tablo, liste, alıntı, kaçış', () => {
  assert.deepEqual(splitHeadingId('Yurt dışı {#yurtdisi-aktarim}'), { text: 'Yurt dışı', id: 'yurtdisi-aktarim' });
  const html = renderMarkdown('## Madde {#m1}\n\n| A | B |\n|---|---|\n| 1 \\| 2 | **k** |\n\n- bir\n- iki\n\n1. a\n2. b\n\n> **TASLAK** not\n\n---\n\n\\*yıldız\\*', { headingOffset: 1 });
  assert.match(html, /<h3 id="m1">Madde<\/h3>/);
  assert.match(html, /<td>1 \| 2<\/td><td><strong>k<\/strong><\/td>/);
  assert.match(html, /<ul><li>bir<\/li><li>iki<\/li><\/ul>/);
  assert.match(html, /<ol><li>a<\/li><li>b<\/li><\/ol>/);
  assert.match(html, /<blockquote><p><strong>TASLAK<\/strong> not<\/p><\/blockquote>/);
  assert.match(html, /<hr>/);
  assert.match(html, /<p>\*yıldız\*<\/p>/);
  assert.equal(inline('tek * yıldız'), 'tek * yıldız');
});

test('markdown: escapeMd dış girdinin biçim enjeksiyonunu önler; plainText', () => {
  const v = escapeMd('**Ali** [x](https://kötü) | <b>\nsatır');
  assert.equal(inline(v), '**Ali** [x](https://kötü) | &lt;b&gt; satır');
  assert.equal(plainText('# Başlık {#b}\n\n**kalın** [Künye](legal:kunye) [w](https://a.b)'), 'Başlık\n\nkalın Künye w (https://a.b)');
});

// ---------------------------------------------------------------- ön bilgi, sürüm, şablon
test('ön bilgi ayrıştırma ve sürüm karşılaştırma', () => {
  const { meta, body } = parseFrontMatter('---\nid: a\nversion: 1.2.3\nrequires: signup, checkout\nkind: "contract"\n---\n# A\n');
  assert.deepEqual(meta, { id: 'a', version: '1.2.3', requires: ['signup', 'checkout'], kind: 'contract' });
  assert.equal(body, '# A\n');
  assert.deepEqual(parseFrontMatter('düz').meta, {});
  assert.deepEqual(parseVersion('1.2.3'), [1, 2, 3]);
  assert.equal(parseVersion('1.2'), null);
  assert.equal(compareVersion('1.10.0', '1.9.9'), 1);
  assert.equal(needsReaccept(null, '1.0.0'), true);
  assert.equal(needsReaccept('1.0.0', '1.0.5'), false, 'yama sürümü yeniden onay istemez');
  assert.equal(needsReaccept('1.0.0', '1.1.0'), true);
  assert.equal(needsReaccept('1.4.0', '2.0.0'), true);
});

test('şablon: eksik alan işaretlenir, sipariş alanı sonraya kalır, değerler kaçışlanır', () => {
  const r = fillTemplate('{{sirket.unvan}} / {{sirket.bos}} / {{siparis.no}} / {{x.__proto__}}', { sirket: { unvan: 'A*B', bos: ' ' } }, { skip: (k) => k.startsWith('siparis.') });
  assert.equal(r.text, 'A\\*B / [DOLDURULACAK: sirket.bos] / {{siparis.no}} / [DOLDURULACAK: x.__proto__]');
  assert.deepEqual(r.missing, ['sirket.bos', 'x.__proto__']);
  assert.equal(fillOrder('{{siparis.no}} {{siparis.alici.ad}}', null, { placeholder: '[P]' }), '\\[P\\] \\[P\\]');
  assert.equal(fillOrder('{{siparis.no}} {{siparis.alici.ad}}', { no: 'S-1', alici: { ad: '<Ali>' } }), 'S-1 <Ali\\>');
  assert.equal(inline(fillOrder('{{siparis.ad}}', { ad: '<Ali>' })), '&lt;Ali&gt;');
  assert.deepEqual(orderFields('{{siparis.no}} {{sirket.x}} {{siparis.alici.ad}}'), ['alici.ad', 'no']);
});

test('normDoc geçersiz girdiyi reddeder', () => {
  assert.throws(() => normDoc({ id: 'A B', version: '1.0.0' }));
  assert.throws(() => normDoc({ id: 'a', version: '1' }));
  assert.throws(() => normDoc({ id: 'a', version: '1.0.0', kind: 'x' }));
  assert.throws(() => normDoc({ id: 'a', version: '1.0.0', requires: ['odeme'] }));
  assert.throws(() => normDoc({ id: 'a', version: '1.0.0', status: 'final' }));
  assert.equal(normDoc({ id: 'a', version: '1.0.0' }).status, STATUS_DRAFT, 'varsayılan durum taslak');
});

// ---------------------------------------------------------------- kabul kaydı
test('kabul kaydı: sürüm ve özetle; yama → güncellendi, küçük sürüm → yeniden onay', () => {
  const c = clock();
  const st = createAcceptanceStore(mem(), { now: c.now });
  const d = doc();
  assert.equal(st.status(d), 'none');
  const r = st.accept(d, { context: 'checkout' });
  assert.deepEqual(r, { id: 'kosul', version: '1.0.0', hash: 'h1', at: '2027-01-01T00:00:00.000Z', action: 'accept', context: 'checkout', lang: 'tr' });
  assert.equal(st.status(d), 'current');
  assert.equal(st.status(doc({ hash: 'h2' })), 'updated', 'aynı sürümde içerik değişti');
  assert.equal(st.status(doc({ version: '1.0.1', hash: 'h2' })), 'updated');
  assert.equal(st.status(doc({ version: '1.1.0' })), 'outdated');
  assert.deepEqual(pendingFor('checkout', [doc({ version: '1.1.0' }), doc({ id: 'b', requires: ['signup'] })], st).map((x) => x.id), ['kosul']);
});

test('aydınlatma kabul değil "okundu" olarak; rıza madde madde, geri alma da kayıtlı', () => {
  const c = clock();
  const st = createAcceptanceStore(mem(), { now: c.now });
  const notice = doc({ id: 'kvkk', kind: 'notice' });
  assert.equal(st.acknowledge(notice).action, 'ack');
  const cons = doc({ id: 'riza', kind: 'consent', requires: [], body: '# R\n\n## Yurt dışı {#yurtdisi}\n\nx\n\n### İleti {#ileti}\n\ny\n\n## Kimliksiz\n' });
  assert.deepEqual(consentItems(cons), [{ id: 'yurtdisi', title: 'Yurt dışı', body: 'x' }, { id: 'ileti', title: 'İleti', body: 'y' }]);
  assert.deepEqual(consentItems(notice), []);
  assert.equal(st.consentGranted(cons, 'yurtdisi'), false, 'varsayılan kapalı');
  st.setConsent(cons, 'yurtdisi', true); c.tick();
  assert.equal(st.consentGranted(cons, 'yurtdisi'), true);
  assert.equal(st.consentGranted(doc({ ...cons, version: '1.1.0' }), 'yurtdisi'), false, 'rıza metni değişince verili sayılmaz');
  const w = st.setConsent(cons, 'yurtdisi', false);
  assert.equal(w.action, 'withdraw');
  assert.equal(st.consentGranted(cons, 'yurtdisi'), false);
  assert.deepEqual(st.history().map((h) => h.action), ['ack', 'grant', 'withdraw']);
  const ex = JSON.parse(st.exportJson());
  assert.equal(ex.format, 'voltcad-legal-acceptance');
  assert.equal(ex.history.length, 3);
  let n = 0; st.onChange(() => n++); st.clear();
  assert.equal(n, 1);
  assert.equal(st.history().length, 0);
});

test('kabul geçmişi sınırlıdır; bozuk depo güvenle okunur', () => {
  const st = createAcceptanceStore(mem());
  for (let i = 0; i < HISTORY_MAX + 20; i++) st.accept(doc());
  assert.equal(st.history().length, HISTORY_MAX);
  const bad = createAcceptanceStore({ get: () => { throw new Error('bozuk'); }, set: () => { throw new Error('dolu'); } });
  assert.equal(bad.status(doc()), 'none');
  assert.doesNotThrow(() => bad.accept(doc()));
});

test('ödeme kapısı: bütün metinler + cayma istisnası; canlıda taslak reddedilir; kanıtta metin yok', () => {
  const st = createAcceptanceStore(mem());
  const a = doc({ id: 'on-bilgi', body: 'GİZLİ METİN' }), b = doc({ id: 'mesafeli' }), draft = doc({ id: 'tsk', status: 'taslak' });
  let g = checkoutGate({ docs: [a, b], store: st, withdrawalWaiver: true });
  assert.deepEqual(g.pending, ['on-bilgi', 'mesafeli']);
  assert.equal(g.ok, false);
  st.accept(a); st.accept(b);
  assert.equal(checkoutGate({ docs: [a, b], store: st }).ok, false, 'cayma istisnası onayı ayrı gerekli');
  assert.equal(checkoutGate({ docs: [a, b], store: st, withdrawalWaiver: true }).ok, true);
  st.accept(draft);
  g = checkoutGate({ docs: [a, b, draft], store: st, withdrawalWaiver: true, live: true });
  assert.equal(g.ok, false);
  assert.deepEqual(g.notReady, [{ id: 'tsk', lang: 'tr', kind: 'draft' }]);
  assert.equal(checkoutGate({ docs: [a, b, draft], store: st, withdrawalWaiver: true }).ok, true, 'sandbox: taslakla deneme serbest');
  const proof = acceptanceProof(st, [a, b], { ids: ['on-bilgi'] });
  assert.equal(proof.docs.length, 1);
  assert.ok(!JSON.stringify(proof).includes('GİZLİ METİN'));
  assert.deepEqual(Object.keys(proof.docs[0]).sort(), ['action', 'at', 'context', 'hash', 'id', 'lang', 'version']);
});

test('hazırlık: açık avukat kararı, TASLAK uyarısı ve geçersiz yürürlük tarihi canlı satışı engeller', () => {
  const kinds = (o) => readiness([doc(o)]).issues.map((i) => i.kind);
  assert.deepEqual(kinds({}), []);
  for (const m of ['[AVUKAT: süre]', '[AVUKAT]', '[AVUKAT / MALİ MÜŞAVİR: iade kuralı]', '[MALİ MÜŞAVİR: KDV]', '[LAWYER: period]', '[LAWYER / ACCOUNTANT: x]', '[DOLDURULACAK: x]', '{{şirket.unvan}}']) assert.deepEqual(kinds({ body: 'Süre ' + m + '.' }), ['open'], m);
  assert.deepEqual(kinds({ body: '[AVUKATLIK bürosu](https://ornek.tr) [AVUKAT](legal:kunye) {{siparis.no}}' }), [], 'bağlantı ve sipariş alanı karar değildir');
  assert.deepEqual(kinds({ body: 'x [DOLDURULACAK: sirket.unvan]', missing: ['sirket.unvan'] }), ['missing'], 'aynı eksik iki kez bildirilmez');
  assert.deepEqual(kinds({ body: '> **TASLAK — avukat onayı gerekli.**\n\nMetin' }), ['draftNotice']);
  assert.deepEqual(kinds({ body: '> **DRAFT (TASLAK)** x' }), ['draftNotice']);
  assert.deepEqual(kinds({ effective: '[avukat onayından sonra belirlenecek]' }), ['effective']);
  assert.deepEqual(kinds({ effective: '' }), ['effective']);
  assert.equal(isIsoDate('2027-02-28'), true);
  for (const bad of ['2027-02-30', '2027-13-01', '01.01.2027', '2027-1-1', null]) assert.equal(isIsoDate(bad), false, String(bad));
  // inceleme bulgusu: durum çevrilip alanlar doldurulsa da gerçek metinlerdeki açık kararlar kapıyı kapalı tutar
  const flipped = loadDocs().map((d) => ({ ...d, status: 'yururlukte', missing: [] }));
  const open = new Set(readiness(flipped).issues.filter((i) => i.kind === 'open').map((i) => i.lang + '/' + i.id));
  for (const id of ['abonelik-kosullari', 'acik-riza', 'kvkk-aydinlatma', 'mesafeli-satis', 'on-bilgilendirme']) for (const l of ['tr', 'en']) assert.ok(open.has(`${l}/${id}`), l + '/' + id);
});

test('canlı hazırlık çeviriyle birlikte bağlayıcı Türkçe aslı da denetler', () => {
  const en = doc({ lang: 'en', hash: 'e1' });
  assert.equal(liveReadiness([en], [en, doc()]).ok, true);
  assert.deepEqual(liveReadiness([en], [en, doc({ status: 'taslak' })]).issues, [{ id: 'kosul', lang: 'tr', kind: 'draft' }]);
  assert.deepEqual(liveReadiness([en], [en]).issues, [{ id: 'kosul', lang: 'tr', kind: 'binding' }]);
  const st = createAcceptanceStore(mem()); st.accept(en);
  assert.equal(checkoutGate({ docs: [en], store: st, withdrawalWaiver: true, live: true }).ok, false);
  assert.equal(checkoutGate({ docs: [en], bindingDocs: [doc()], store: st, withdrawalWaiver: true, live: true }).ok, true);
});

test('sipariş: eksik alan kapıyı kapatır; onay bu siparişe ait olmalı', () => {
  const d = doc({ body: 'No {{siparis.no}} toplam {{siparis.toplam}} alıcı {{siparis.alici.ad}}' });
  assert.deepEqual(missingOrder([d], null), ['alici.ad', 'no', 'toplam']);
  assert.deepEqual(missingOrder([d], { no: 'S-1', toplam: 0, alici: { ad: ' ' } }), ['alici.ad'], 'sıfır tutar geçerli, boşluk eksik');
  assert.deepEqual(missingOrder([d], { no: 'S-1', toplam: NaN, alici: 'Ali' }), ['alici.ad', 'toplam']);
  const order = { no: 'S-1', toplam: '100', alici: { ad: 'Ali' } };
  const st = createAcceptanceStore(mem());
  st.accept(d, { order: 'S-1' });
  assert.equal(checkoutGate({ docs: [d], store: st, order, withdrawalWaiver: true }).ok, true);
  const g = checkoutGate({ docs: [d], store: st, order: { ...order, toplam: '' }, withdrawalWaiver: true });
  assert.equal(g.ok, false); assert.deepEqual(g.missingOrder, ['toplam']);
  assert.deepEqual(checkoutGate({ docs: [d], store: st, order: { ...order, no: 'S-2' }, withdrawalWaiver: true }).pending, ['kosul']);
});

test('cayma istisnası onayı geçmişe, dışa aktarmaya ve kanıta girer', () => {
  const s = mem();
  const st = createAcceptanceStore(s);
  const d = doc({ id: 'mesafeli-satis' });
  st.waive(d, { order: 'S-1', text: 'İfade', textHash: 'th', context: 'checkout' });
  const again = createAcceptanceStore(s); // yeniden başlatma
  const ex = JSON.parse(again.exportJson());
  assert.equal(ex.waiver.text, 'İfade');
  assert.deepEqual(ex.history.map((h) => [h.action, h.order]), [['waiver', 'S-1']]);
  const w = acceptanceProof(again, [d]).withdrawalWaiver;
  assert.deepEqual([w.doc, w.version, w.hash, w.order, w.textHash], ['mesafeli-satis', '1.0.0', 'h1', 'S-1', 'th']);
  assert.ok(w.at);
  assert.equal(acceptanceProof(again, [doc({ id: 'baska' })]).withdrawalWaiver, undefined);
  again.clear();
  assert.equal(again.waiver(), null);
});

test('depolama yazılamazsa kayıt oturum boyunca bellekte kalır ve persisted false olur', () => {
  let full = true, v = null;
  const st = createAcceptanceStore({ get: () => v, set: (x) => { if (full) throw new Error('dolu'); v = JSON.parse(JSON.stringify(x)); } });
  assert.equal(st.persisted(), true);
  st.accept(doc());
  assert.equal(st.persisted(), false);
  assert.equal(acceptanceProof(st, [doc()]).docs.length, 1, 'kanıt boş kalmaz');
  full = false;
  st.accept(doc({ id: 'b' }));
  assert.equal(st.persisted(), true);
  assert.deepEqual(Object.keys(v.docs), ['kosul', 'b'], 'bellekteki kayıt sonraki yazmada kalıcı olur');
});

test('durum: çevirinin farklı özeti "küçük düzeltme" sayılmaz', () => {
  const st = createAcceptanceStore(mem());
  st.accept(doc());
  assert.equal(st.status(doc({ lang: 'en', hash: 'e1' })), 'current');
  assert.equal(st.status(doc({ lang: 'en', hash: 'e1', version: '1.0.1' })), 'updated');
  assert.equal(st.status(doc({ lang: 'en', hash: 'e1', version: '1.1.0' })), 'outdated');
  st.accept(doc({ lang: 'en', hash: 'e1' }), { trHash: 'h1' });
  assert.equal(st.status(doc()), 'current');
  assert.equal(st.status(doc({ hash: 'h2' })), 'updated', 'Türkçe asıl değişti (trHash)');
});

test('rıza maddesi metni: alt başlık dahil, sonraki madde ve sürüm geçmişi hariç', () => {
  const cons = doc({ kind: 'consent', body: '# R {#r}\n\nGiriş\n\n## A {#a}\n\nmetin a\n\n### Alt\n\nalt metin\n\n## B {#b}\n\nmetin b\n\n---\n\nSürüm geçmişi\n' });
  assert.deepEqual(consentItems(cons).map((x) => x.body), ['metin a\n\n### Alt\n\nalt metin', 'metin b']);
  for (const d of loadDocs().filter((x) => x.kind === 'consent')) for (const it of consentItems(d)) assert.ok(it.body.length > 100, d.lang + ' ' + it.id);
});

// ---------------------------------------------------------------- çerez
test('çerez: zorunlu dışı varsayılan kapalı; politika sürümü değişince yeniden sorulur', () => {
  const s = mem();
  const c = createCookieStore(s, { policyVersion: '1.0.0' });
  assert.equal(c.decided(), false);
  assert.equal(c.allowed('necessary'), true);
  for (const cat of ['preferences', 'analytics', 'marketing']) assert.equal(c.allowed(cat), false);
  assert.equal(c.allowed('bilinmeyen'), false);
  assert.equal(c.rejectAll().method, 'reject');
  assert.equal(c.decided(), true);
  assert.equal(c.allowed('analytics'), false);
  c.set({ analytics: true, necessary: false, extra: true });
  assert.deepEqual(s.get().choices, { preferences: false, analytics: true, marketing: false });
  assert.equal(c.allowed('analytics'), true);
  c.acceptAll();
  assert.equal(c.allowed('marketing'), true);
  assert.equal(createCookieStore(s, { policyVersion: '1.0.3' }).decided(), true, 'yama sürümü yeniden sormaz');
  const c2 = createCookieStore(s, { policyVersion: '1.1.0' });
  assert.equal(c2.decided(), false);
  assert.equal(c2.allowed('marketing'), false, 'eski politika rızası yeni sürümde geçersiz');
  assert.deepEqual(COOKIE_CATEGORIES.filter((x) => x.required).map((x) => x.id), ['necessary']);
});

// ---------------------------------------------------------------- metinler ve üretici
test('metinler: hepsi TASLAK işaretli, Türkçe + İngilizce, beklenen akışlar', () => {
  const docs = loadDocs();
  const tr = pickDocs(docs, 'tr');
  assert.deepEqual(tr.map((d) => d.id), ['on-bilgilendirme', 'mesafeli-satis', 'abonelik-kosullari', 'kvkk-aydinlatma', 'acik-riza', 'cerez-politikasi', 'kunye']);
  for (const d of docs) {
    assert.equal(d.status, STATUS_DRAFT, `${d.lang}/${d.id} taslak olmalı`);
    assert.match(d.body, /TASLAK/, `${d.lang}/${d.id} gövdesinde TASLAK uyarısı`);
    assert.match(d.hash, /^[0-9a-f]{64}$/);
  }
  assert.equal(pickDocs(docs, 'en').every((d) => d.lang === 'en'), true);
  assert.equal(pickDocs(docs, 'de').every((d) => d.lang === 'tr'), true, 'çevirisi olmayan dilde Türkçe asıl');
  const checkout = tr.filter((d) => d.requires.includes('checkout')).map((d) => d.id);
  assert.deepEqual(checkout, ['on-bilgilendirme', 'mesafeli-satis', 'abonelik-kosullari', 'kvkk-aydinlatma']);
  assert.deepEqual(tr.filter((d) => d.requires.includes('signup')).map((d) => d.id), ['abonelik-kosullari', 'kvkk-aydinlatma']);
  assert.equal(tr.find((d) => d.id === 'kvkk-aydinlatma').kind, 'notice', 'aydınlatma ayrı tür (rıza ile birleşmez)');
  assert.deepEqual(consentItems(tr.find((d) => d.id === 'acik-riza')).map((x) => x.id), ['yurtdisi-aktarim', 'ticari-ileti']);
  assert.ok(orderFields(tr.find((d) => d.id === 'on-bilgilendirme').body).includes('toplam'));
  const r = readiness(docs);
  assert.equal(r.ok, false);
  assert.ok(r.issues.some((i) => i.kind === 'missing' && i.key === 'sirket.unvan'));
});

test('üretilen dosyalar güncel (node tools/build-legal.mjs --check) ve uygulama modülüyle aynı', () => {
  const out = outputs(loadDocs());
  for (const [rel, txt] of Object.entries(out)) assert.equal(fs.readFileSync(path.join(DEFAULT_ROOT, rel), 'utf8').replace(/\r\n/g, '\n'), txt, rel + ' güncel değil: node tools/build-legal.mjs');
  assert.deepEqual(LEGAL_DOCS, loadDocs());
  for (const [rel, txt] of Object.entries(out)) {
    if (!rel.endsWith('.html')) continue;
    assert.match(txt, /http-equiv="Content-Security-Policy" content="default-src 'none'/, rel);
    assert.ok(!/<script/i.test(txt), rel + ' betik içermez');
    assert.match(txt, /TASLAK/, rel);
  }
});

test('üretici: --release taslak ve eksik alanda 1, hazır kümede 0', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'voltcad-legal-'));
  try {
    const w = (rel, s) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), s); };
    w('docs/legal/sirket.json', JSON.stringify({ sirket: { unvan: '' } }));
    w('docs/legal/tr/kunye.md', '---\nid: kunye\ntitle: Künye\nversion: 1.0.0\nstatus: yururlukte\nkind: info\neffective: 2027-01-01\n---\n# Künye\n\n{{sirket.unvan}}\n');
    const log = console.log, err = console.error;
    console.log = () => {}; console.error = () => {};
    try {
      assert.equal(run([`--root=${root}`, '--release']), 1);
      w('docs/legal/sirket.json', JSON.stringify({ sirket: { unvan: 'Örnek A.Ş.' } }));
      assert.equal(run([`--root=${root}`, '--release']), 0);
      assert.equal(run([`--root=${root}`, '--check']), 1, 'üretilmemiş');
      const keep = fs.readFileSync(path.join(root, 'docs/legal/tr/kunye.md'), 'utf8');
      for (const [bad, re] of [[keep + '\n[AVUKAT: süre]\n', /açık karar.*\[AVUKAT: süre\]/], [keep + '\n> **TASLAK — avukat onayı gerekli.**\n', /TASLAK uyarısı kalmış/], [keep.replace('2027-01-01', '[avukat onayından sonra belirlenecek]'), /yürürlük tarihi/]]) {
        const lines = []; console.error = (x) => lines.push(x);
        w('docs/legal/tr/kunye.md', bad);
        assert.equal(run([`--root=${root}`, '--release']), 1);
        assert.match(lines.join('\n'), re);
      }
      console.error = () => {};
      w('docs/legal/tr/kunye.md', keep);
      assert.equal(run([`--root=${root}`]), 0);
      assert.equal(run([`--root=${root}`, '--check']), 0);
      assert.match(fs.readFileSync(path.join(root, 'public/legal/kunye.html'), 'utf8'), /Örnek A\.Ş\./);
      w('public/legal/eski.html', 'x');
      assert.equal(run([`--root=${root}`, '--check']), 1, 'kaynağı silinmiş sayfa bayat sayılır');
      w('docs/legal/en/kunye.md', '---\nid: kunye\ntitle: Imprint\nversion: 2.0.0\nstatus: yururlukte\nkind: info\n---\nx\n');
      assert.throws(() => loadDocs(root), /Türkçe asılla aynı/);
    } finally { console.log = log; console.error = err; }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- arayüz kaydı
test('YASAL / CEREZ komutları kayıtlı ve inceleme modunda izinli', async () => {
  const m = await import('../src/ext/legal.js');
  assert.equal(registry.commands.YASAL, 'legal');
  assert.equal(registry.commands.LEGAL, 'legal');
  assert.equal(registry.commands.KVKK, 'legal');
  assert.equal(registry.commands.CEREZ, 'cookies');
  assert.equal(registry.commands.COOKIES, 'cookies');
  assert.equal(typeof registry.actions.legal, 'function');
  for (const n of ['legal', 'cookies']) { assert.ok(REVIEW_ALLOW.includes(n)); assert.ok(!REVIEW_DENY.includes(n)); }
  assert.equal(m.cookieAllowed('necessary'), true);
  assert.equal(m.cookieAllowed('analytics'), false, 'DOM yokken / tercih yokken kapalı');
  assert.equal(m.docLang('tr'), 'tr');
  assert.equal(m.docLang('de'), 'en');
  const proof = await m.legalProof();
  assert.equal(proof.format, 'voltcad-legal-proof');
  assert.deepEqual(proof.docs, []);
  assert.equal((await m.loadLegalDocs()).length, LEGAL_DOCS.length);
  assert.equal(await m.showCookieBarIfNeeded(), false, 'DOM yokken şerit yok');
});
