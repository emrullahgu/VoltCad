// rc5 denemesi: masaüstünde "site" / "bu tarayıcıda" metinleri; kesilen Almanca etiketler; üst üste binen ileti, tur; kurtarma adı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DESKTOP_TEXT } from '../src/masaustu-metin.js';
import { t, setTextVariants, addCatalog, applyDom } from '../src/i18n.js';
import { recoveredName } from '../src/savesafe.js';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const LANGS = ['en', 'de', 'fr', 'es', 'it', 'pt-BR', 'pl', 'ru', 'ar', 'ja', 'zh-CN', 'ko'];
const WEB = /\bsite\b|taray[ıi]c|browser|website|navigateur|navegador|przeglądark|браузер|сайт|المتصفح|الموقع|ブラウザ|サイト|浏览器|网站|브라우저|사이트/i;

test('masaüstünde tarayıcı / site yerine bilgisayar / program yazar; web metni değişmez', () => {
  const html = read('index.html'), web = [...DESKTOP_TEXT.keys()][0];
  assert.ok(html.includes(web), 'başlangıç ekranının metni eşlemede');
  assert.equal(t(web), web);
  setTextVariants(DESKTOP_TEXT);
  try {
    assert.match(t(web), /program internetsiz de çalışır/);
    assert.equal(t('Yerel depo{v}', { v: '' }), t('Tarayıcı deposu{v}', { v: '' }));
    const el = { a: { 'data-i18n': web }, getAttribute(k) { return this.a[k] ?? null; }, setAttribute() {}, querySelectorAll: () => [] };
    applyDom(el); assert.doesNotMatch(el.textContent, WEB);
  } finally { setTextVariants(null); }
  assert.match(read('src/boot.js'), /if \(globalThis\.desktop\) setTextVariants\(DESKTOP_TEXT\);[\s\S]*import\('\.\/main\.js'\)/);
});
test('masaüstü metinleri 12 dilde çevrilidir ve hiçbiri tarayıcıdan söz etmez; web metinleri kaynakta kullanılır', () => {
  for (const [w, d] of DESKTOP_TEXT) { assert.match(w, WEB); assert.doesNotMatch(d, WEB); }
  for (const l of LANGS) {
    const m = JSON.parse(read(`src/locales/${l}/u-rc5-arayuz.json`));
    for (const d of DESKTOP_TEXT.values()) { assert.ok(m[d], `${l}: ${d}`); assert.doesNotMatch(m[d], WEB, l); }
  }
  const src = fs.readdirSync(new URL('../src/', import.meta.url), { recursive: true }).filter((f) => /\.js$/.test(f) && !/masaustu-metin|locales/.test(f)).map((f) => read('src/' + String(f).replace(/\\/g, '/'))).join('\n') + read('index.html');
  for (const w of DESKTOP_TEXT.keys()) assert.ok(src.includes(w), 'kullanılmayan eşleme: ' + w);
});
test('kurtarılan çizimin adı her kurtarmada uzamaz', () => {
  assert.equal(recoveredName('pano.dwg'), 'pano_kurtarilan.vcad');
  assert.equal(recoveredName('pano_kurtarilan.vcad'), 'pano_kurtarilan.vcad');
  assert.equal(recoveredName('pano_kurtarilan_kurtarilan.dxf', 'dxf'), 'pano_kurtarilan.dxf');
  for (const f of ['src/main.js', 'src/ext/filetabs.js']) assert.doesNotMatch(read(f), /\}?_kurtarilan\./, f);
});
test('etiketler sözcük ortasından kesilmez; ileti komut satırlarını, tur örnek düğmelerini örtmez', () => {
  const rule = (css, sel) => { const i = css.indexOf(sel + ' {'); assert.ok(i >= 0, sel); return css.slice(i, css.indexOf('}', i)); };
  const menu = read('src/ui/menu/menu.css'), dock = read('src/ui/dock/dock.css'), wel = read('src/ext/welcome.js');
  assert.match(rule(menu, '.vc-rb.big, .vc-rp-c'), /width: min-content; min-width: 70px/);
  assert.match(rule(dock, '.dock-rail button'), /min-width: 58px/);
  assert.match(rule(wel, '.empty-card .vc-sample'), /min-width: min-content/);
  assert.match(rule(read('src/style.css'), '.toast'), /top: 14px/); assert.doesNotMatch(rule(read('src/style.css'), '.toast'), /bottom:/);
  assert.match(wel, /\.canvas-wrap:has\(\.vc-tour\) \.empty \{ padding-inline-end: 352px; \}/);
});
