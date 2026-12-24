// Ü6.8 onay diyaloğu ve çerez kaydı (src/ext/legal.js): sahte DOM ve ana makineyle uçtan uca akış
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { setLang } from '../src/i18n.js';
import { LEGAL_DOCS } from '../src/legal/texts.generated.js';
import { COOKIE_POLICY_VERSION } from '../src/legal/cookie-policy.generated.js';
import { fillOrder, pickDocs, WAIVER_TEXT } from '../src/legal/model.js';
import { sha256Hex } from '../src/plugin-host.js';
import { createLegal } from '../server/src/legal.js';

class El {
  constructor(tag, attrs = {}, kids = []) {
    this.tag = tag; this.attrs = {}; this.kids = []; this.listeners = {}; this.checked = false; this.disabled = false; this.open = false; this.innerHTML = '';
    this.classList = { contains: () => false, add() {}, remove() {} };
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) this.addEventListener(k.slice(2), v); else if (k === 'disabled') this.disabled = v; else this.attrs[k] = v;
    }
    this.append(...kids);
  }
  append(...x) { for (const c of x.flat()) if (c != null && c !== false) this.kids.push(c); }
  replaceChildren(...x) { this.kids = []; this.append(...x); }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  fire(t, ev = {}) { for (const f of this.listeners[t] || []) f({ preventDefault() { ev.prevented = true; }, target: this, ...ev }); return ev; }
  closest() { return null; }
  scrollIntoView() { this.scrolled = true; }
  set textContent(s) { this.kids = [String(s)]; }
  get textContent() { return this.innerHTML + this.kids.map((k) => (k instanceof El ? k.textContent : String(k))).join(' '); }
  *walk() { yield this; for (const k of this.kids) if (k instanceof El) yield* k.walk(); }
  all(pred) { return [...this.walk()].filter(pred); }
}
const h = (tag, attrs, ...kids) => new El(tag, attrs, kids);
const ls = new Map();
let full = false;
globalThis.localStorage = {
  getItem: (k) => ls.get(k) ?? null,
  setItem: (k, v) => { if (full) throw new Error('QuotaExceededError'); ls.set(k, String(v)); },
  removeItem: (k) => ls.delete(k),
};
globalThis.window = { desktop: { call() {} } }; // masaüstü
globalThis.document = { getElementById: () => null, createElement: (t) => new El(t), head: { append() {} }, body: { append() {} } };
const toasts = [];
let script = () => {};
let forms = 0;
setHost({
  h, toast: (m, e) => toasts.push([m, !!e]),
  openDlg: (build) => new Promise((resolve) => { forms++; const f = new El('form'); build(f, resolve, () => {}); script(f, resolve); }),
});
const legal = await import('../src/ext/legal.js');

const button = (f, re) => f.all((e) => e.tag === 'button' && re.test(e.textContent))[0];
const boxes = (f) => f.all((e) => e.tag === 'input');
const approveAll = (f) => { for (const b of boxes(f)) { b.checked = true; b.fire('change'); } button(f, /Onayla|Confirm/).fire('click'); };
const ORDER = { no: 'S-1', tarih: '2027-01-02', urun: 'VoltCAD Pro', kademe: 'Pro', donem: 'Yıllık', tutar: '1000', kdv: '200', toplam: '1200', para: 'TRY', odeme: 'Kart', alici: { ad: 'Örnek Alıcı', eposta: 'a@ornek.test', adres: 'Örnek Sok. 1' } };
const reset = () => { full = false; legal.acceptance.clear(); toasts.length = 0; forms = 0; script = () => {}; setLang('tr'); };
/** Belgeleri geçici olarak yürürlükteki temiz metinler yapar (canlı akış sınaması) */
async function withFinal(fn, only = () => true) {
  const keep = LEGAL_DOCS.map((d) => ({ ...d }));
  for (const d of LEGAL_DOCS) if (only(d)) Object.assign(d, { status: 'yururlukte', effective: '2027-01-01', missing: [], body: d.body.replace(/^> .*$/gm, '').replace(/\[(AVUKAT|LAWYER|DOLDURULACAK)[^\]]*\]/g, 'x') });
  try { return await fn(); } finally { LEGAL_DOCS.forEach((d, i) => Object.assign(d, keep[i])); }
}

test('ödeme: sipariş alanı eksikse diyalog açılmadan reddedilir (sınama ve canlı)', async () => {
  reset();
  let r = await legal.requireAcceptance('checkout', { order: null });
  assert.equal(r.ok, false);
  assert.ok(r.missingOrder.includes('toplam') && r.missingOrder.includes('alici.adres'));
  r = await withFinal(() => legal.requireAcceptance('checkout', { order: { ...ORDER, kdv: '' }, live: true }));
  assert.deepEqual([r.ok, r.missingOrder, r.proof], [false, ['kdv'], null]);
  assert.equal(forms, 0);
  assert.equal(toasts.length, 2);
  assert.equal(legal.acceptance.history().length, 0);
});

test('ödeme: kanıt siparişe bağlı; cayma onayı kayıtta; zorunlu metin ids ile atlanamaz', async () => {
  reset();
  script = approveAll;
  const a = await legal.requireAcceptance('checkout', { order: ORDER, ids: ['mesafeli-satis'] });
  assert.equal(a.ok, true); assert.equal(a.waiver, true); assert.equal(a.stored, true);
  assert.deepEqual(a.proof.docs.map((d) => d.id), ['on-bilgilendirme', 'mesafeli-satis', 'abonelik-kosullari', 'kvkk-aydinlatma']);
  const b = await legal.requireAcceptance('checkout', { order: { ...ORDER, no: 'S-2', toplam: '2400' } });
  const rec = (r, id) => r.proof.docs.find((d) => d.id === id);
  for (const id of ['on-bilgilendirme', 'mesafeli-satis']) {
    assert.equal(rec(a, id).order, 'S-1'); assert.equal(rec(b, id).order, 'S-2');
    assert.notEqual(rec(a, id).filledHash, rec(b, id).filledHash);
    assert.equal(rec(a, id).filledHash, sha256Hex(fillOrder(LEGAL_DOCS.find((d) => d.lang === 'tr' && d.id === id).body, ORDER)), 'sunucu yeniden hesaplayabilir');
  }
  assert.equal(rec(a, 'kvkk-aydinlatma').filledHash, undefined);
  const w = a.proof.withdrawalWaiver;
  assert.deepEqual([w.doc, w.order, w.textHash], ['mesafeli-satis', 'S-1', sha256Hex(WAIVER_TEXT)]);
  assert.ok(w.version && w.hash && w.at);
  const ex = JSON.parse(legal.acceptance.exportJson());
  assert.deepEqual(ex.history.filter((x) => x.action === 'waiver').map((x) => x.order), ['S-1', 'S-2']);
  assert.equal((await legal.legalProof()).withdrawalWaiver.order, 'S-2');
  assert.ok(!JSON.stringify(a.proof).includes('Örnek'), 'kanıtta kişisel sipariş alanı yok');
});

test('sözleşme: gerçek pencerenin kanıtını sunucu doğrular (Türkçe, İngilizce ve yalnız arayüzü çevrili dil); başka siparişle geçmez', async () => {
  const L = createLegal();
  for (const lang of ['tr', 'en', 'de']) {
    reset();
    setLang(lang);
    script = (f) => { for (const b of boxes(f)) { b.checked = true; b.fire('change'); } f.all((e) => e.tag === 'button').at(-1).fire('click'); };
    const a = await legal.requireAcceptance('checkout', { order: ORDER });
    assert.equal(a.ok, true, lang);
    const rec = L.verify('checkout', a.proof, { order: ORDER });
    assert.equal(rec.docs.length, 4);
    assert.equal(rec.docs[0].lang, lang === 'tr' ? 'tr' : 'en');
    assert.throws(() => L.verify('checkout', a.proof, { order: { ...ORDER, toplam: '1' } }), /uyuşmuyor/);
    const s = await legal.requireAcceptance('signup', { ids: ['abonelik-kosullari', 'kvkk-aydinlatma'] });
    assert.equal(s.ok, true);
    assert.equal(L.verify('signup', s.proof).docs.length, 2);
  }
  reset();
});

test('kutular önceden işaretli değil; biri eksikken onay geçmez', async () => {
  reset();
  script = (f, resolve) => {
    const bs = boxes(f);
    assert.equal(bs.length, 5);
    assert.ok(bs.every((b) => !b.checked));
    bs.slice(0, 4).forEach((b) => { b.checked = true; b.fire('change'); });
    const ok = button(f, /Onayla/);
    assert.equal(ok.disabled, true);
    ok.fire('click');
    assert.equal(legal.acceptance.history().length, 0);
    resolve(null);
  };
  assert.equal((await legal.requireAcceptance('checkout', { order: ORDER })).ok, false);
});

test('depolama doluyken onay kaybolmaz: kanıt tam, stored false ve uyarı', async () => {
  reset();
  full = true;
  script = approveAll;
  const r = await legal.requireAcceptance('checkout', { order: ORDER });
  assert.equal(r.ok, true); assert.equal(r.stored, false);
  assert.equal(r.proof.docs.length, 4); assert.ok(r.proof.withdrawalWaiver);
  assert.ok(toasts.some(([m, e]) => e && /yazılamadı/.test(m)));
  full = false;
});

test('hesap: açık rıza maddesinin metni kutunun yanında; metin bağlantıları aynı diyalogda açılır', async () => {
  reset();
  let checked = false;
  script = (f, resolve) => {
    const txt = f.textContent;
    assert.match(txt, /KVKK md\. 9 uyarınca aktarılmasına açık rıza veriyorum/);
    assert.match(txt, /6563 sayılı Kanun/);
    const docs = f.all((e) => /legal-doc/.test(e.attrs.class || ''));
    const click = (id) => { const a = new El('a'); a.attrs['data-legal'] = id; a.closest = () => a; a.getAttribute = () => id; return docs[0].fire('click', { target: a }); };
    const n = f.all((e) => e.tag === 'details').length;
    assert.equal(click('kvkk-aydinlatma').prevented, true);
    assert.equal(f.all((e) => e.tag === 'details').length, n, 'diyalogdaki metin yeniden eklenmez');
    assert.equal(f.all((e) => e.tag === 'details' && e.open).length, 1);
    click('kunye'); click('kunye'); click('yok');
    const open = f.all((e) => e.tag === 'details' && e.open);
    assert.equal(open.length, 2); assert.match(open[1].textContent, /Künye/); assert.equal(open[1].scrolled, true);
    checked = true;
    const bs = boxes(f);
    bs.slice(0, 3).forEach((b) => { b.checked = true; b.fire('change'); }); // 2 zorunlu + ilk rıza
    button(f, /Onayla/).fire('click'); resolve(null);
  };
  const r = await legal.requireAcceptance('signup');
  assert.ok(checked); assert.equal(r.ok, true);
  assert.deepEqual(r.proof.consents.map((c) => [c.id, c.granted]), [['acik-riza#yurtdisi-aktarim', true]]);
  assert.equal(r.proof.withdrawalWaiver, undefined);
  // ikinci kez: zorunlu metinler güncel, yalnız verilmemiş rıza sorulur; kutuya dokunmadan devam edilebilir
  script = (f) => { assert.equal(boxes(f).length, 1); const ok = button(f, /Onayla/); assert.equal(ok.disabled, false); ok.fire('click'); };
  const again = await legal.requireAcceptance('signup');
  assert.equal(again.ok, true);
  assert.equal(again.proof.docs.length, 2);
});

test('çeviri arayüzü: bağlayıcı Türkçe metin gösterilir ve özeti kaydedilir; canlıda Türkçe asıl da hazır olmalı', async () => {
  reset();
  setLang('en');
  try {
    script = (f, resolve) => {
      assert.ok(/bağlayıcı metin Türkçedir|Turkish text governs/.test(f.textContent));
      assert.match(f.textContent, /# ?Ön Bilgilendirme|Ön Bilgilendirme Formu/);
      assert.match(f.textContent, /Bu sözleşmenin konusu/);
      approveAll(f, resolve);
    };
    const r = await legal.requireAcceptance('checkout', { order: ORDER });
    assert.equal(r.ok, true);
    for (const d of r.proof.docs) {
      const tr = LEGAL_DOCS.find((x) => x.lang === 'tr' && x.id === d.id);
      assert.equal(d.lang, 'en'); assert.equal(d.trHash, tr.hash); assert.notEqual(d.hash, d.trHash);
      if (d.filledHash) assert.equal(d.trFilledHash, sha256Hex(fillOrder(tr.body, ORDER)));
    }
    for (const d of pickDocs(LEGAL_DOCS, 'tr').filter((x) => x.requires.includes('checkout'))) assert.equal(legal.acceptance.status(d), 'current');
    forms = 0;
    const live = await withFinal(() => legal.requireAcceptance('checkout', { order: ORDER, live: true }), (d) => d.lang === 'en');
    assert.equal(live.ok, false); assert.equal(forms, 0);
    assert.ok(live.notReady.length && live.notReady.every((i) => i.lang === 'tr'));
    script = approveAll;
    assert.equal((await withFinal(() => legal.requireAcceptance('checkout', { order: ORDER, live: true }))).ok, true);
  } finally { setLang('tr'); }
});

test('YASAL merkezi: rıza kutusunun yanında madde metni', async () => {
  reset();
  let txt = '';
  script = (f, resolve) => { txt = f.textContent; resolve(null); };
  await legal.openLegalCenter();
  assert.match(txt, /açık rıza veriyorum/);
});

test('çerez tercihi yeniden başlatmada (masaüstü) hemen geçerlidir; metin paketi beklenmez', async () => {
  assert.match(COOKIE_POLICY_VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(legal.cookieAllowed('analytics'), false);
  let n = 0;
  const off = legal.onCookieChange(() => n++);
  script = (f) => button(f, /Tümünü kabul et/).fire('click');
  await legal.openCookiePanel();
  off();
  assert.equal(n, 1);
  assert.equal(legal.cookieAllowed('analytics'), true);
  const again = await import('../src/ext/legal.js?yeniden'); // yeni modül örneği = yeniden başlatma
  assert.equal(again.cookieAllowed('analytics'), true, 'panel ya da şerit açılmadan');
  assert.equal(again.cookieAllowed('marketing'), true);
  assert.ok(registry.actions.cookies);
});
