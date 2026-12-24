// Arayüz dilinde üretilmiş iletinin belgenin çıktı diline çevrilmesi (src/i18nout.js) ve belge dilli tarih
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { numLocale, t, tn, setLang, setOutLang, addCatalog, _resetI18n, LANGS } from '../src/i18n.js';
import { toOut, dateOut } from '../src/i18nout.js';

const load = (c) => { for (const f of readdirSync(new URL(`../src/locales/${c}/`, import.meta.url))) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog(c, JSON.parse(readFileSync(new URL(`../src/locales/${c}/${f}`, import.meta.url), 'utf8'))); };

test('toOut: arayüz ↔ belge dili (tr, en, de, zh), parametreler korunur, kullanıcı metni değişmez', () => {
  _resetI18n(); for (const c of ['en', 'de', 'zh-CN']) load(c);
  const mk = () => [t('KDV oranı girilmemiş (0 alındı) — şablonda ya da dönemde girin'), t('Fiyat farkı ağırlıkları toplamı {wsum} (1 olmalı)', { wsum: (0.95).toLocaleString(numLocale()) }), t('{tag}: bu dönem miktarı negatif ({now}) — önceki kümülatiften az ölçüldü', { tag: 'P-1', now: -3 })];
  for (const [a, b] of [['tr', 'en'], ['en', 'tr'], ['en', 'de'], ['zh-CN', 'en'], ['tr', 'zh-CN']]) {
    setLang(b, { persist: false }); const want = mk();
    setLang(a, { persist: false }); setOutLang(b); const have = mk();
    assert.notDeepEqual(have, want);
    assert.deepEqual(have.map((x) => toOut(x)), want, `${a} → ${b}`);
    assert.deepEqual(want.map((x) => toOut(x)), want, 'zaten çıktı dilinde');
    assert.equal(toOut('Mutfak prizleri 3x2,5 =A1-F2'), 'Mutfak prizleri 3x2,5 =A1-F2');
    assert.equal(toOut(''), ''); assert.equal(toOut(null), '');
  }
  const t0 = Date.now(); for (let i = 0; i < 1000; i++) toOut(t('{tag}: bu dönem miktarı negatif ({now}) — önceki kümülatiften az ölçüldü', { tag: 'P-' + i, now: -i }));
  assert.ok(Date.now() - t0 < 6000, `1000 ileti ${Date.now() - t0} ms`);
  _resetI18n(); void tn;
});

test('dateOut: her dilde yazılı tarih; bozuk tarih olduğu gibi', () => {
  for (const { code } of LANGS) { setOutLang(code); assert.match(dateOut('2026-05-01'), /2026/); assert.notEqual(dateOut('2026-05-01'), '2026-05-01', code); assert.equal(dateOut('2026-02-31'), '2026-02-31'); assert.equal(dateOut('yakında'), 'yakında'); assert.equal(dateOut(''), ''); }
  setOutLang('tr'); assert.equal(dateOut('2026-05-01'), '01.05.2026'); setOutLang('en'); assert.equal(dateOut('2026-05-01'), 'May 1, 2026'); setOutLang(null);
});
