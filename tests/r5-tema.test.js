// r5 — arayüz teması (COLORTHEME) ve palet saydamlığı. Kontrastlar src/ui/theme.css'ten okunan renklerle hesaplanır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mem = new Map([['voltcad.theme', 'light']]);
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const attrs = {}, meta = {};
globalThis.document = { documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; } }, querySelector: () => ({ setAttribute: (k, v) => { meta[k] = v; } }) };
const T = await import('../src/ui/theme.js');
const { SYSVARS } = await import('../src/sysvars.js');
await import('../src/options/sysvars.js');
const O = await import('../src/options/schema.js');
const A = await import('../src/ui/dock/alpha.js');
const M = await import('../src/ui/dock/model.js');
delete globalThis.document;

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const css = fs.readFileSync(path.join(SRC, 'ui/theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const vars = (sel) => Object.fromEntries([...css.slice(css.indexOf(sel + ' {')).split('}')[0].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1].slice(2), m[2].trim()]));
const DARK = vars(':root'), LIGHT = { ...DARK, ...vars(':root[data-theme="light"]') };

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (c) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const mix = (top, a, under) => top.map((v, i) => v * a + under[i] * (1 - a));

test('iki temada da yazı kontrastı en az 4,5:1 (WCAG AA)', () => {
  for (const [name, V] of [['koyu', DARK], ['açık', LIGHT]]) {
    const need = (fg, bg, what) => assert.ok(ratio(fg, bg) >= 4.5, `${name}: ${what} ${ratio(fg, bg).toFixed(2)}`);
    for (const f of ['fg', 'muted', 'link', 'accent2', 'danger', 'ok', 'warn', 'dimfail', 'unchecked']) for (const b of ['bg', 'bg2', 'bg3']) need(rgb(V[f]), rgb(V[b]), `${f} / ${b}`);
    for (const b of ['primary', 'primary-hover', 'active']) need(rgb(V['on-primary']), rgb(V[b]), `beyaz yazı / ${b}`);
    for (const f of ['fg', 'muted', 'toast-error']) need(rgb(V[f]), rgb(V.overlay), `${f} / overlay`);
    for (const b of ['bg', 'bg2']) for (const f of ['fg', 'muted-sel']) need(rgb(V[f]), mix(rgb(V.accent), 0.24, rgb(V[b])), `${f} / seçili satır (${b})`);
    need(rgb(V['muted-sel']), rgb(V.current), 'soluk yazı / geçerli katman');
    for (const f of ['symbol', 'fg']) need(rgb(V[f]), rgb(V['symbol-bg']), `${f} / symbol-bg`);
    for (const b of ['bg', 'bg2', 'bg3']) assert.ok(ratio(rgb(V.accent), rgb(V[b])) >= 3, `${name}: gösterge / ${b}`);
  }
  for (const b of ['bg', 'bg2']) assert.ok(ratio(rgb(LIGHT.control), rgb(LIGHT[b])) >= 3, 'açık temada girdi kenarlığı');
});

test('koyu temanın temel renkleri değişmedi', () => {
  const was = { bg: '#14171c', bg2: '#1b1f26', bg3: '#232833', line: '#2e3542', fg: '#e6e9ef', muted: '#8b94a5', accent: '#2f7cf6', accent2: '#ffb020', danger: '#ff5d5d', ok: '#3cc85a', active: '#1f3d6e', 'active-line': '#2c5596', current: '#1c2a42', control: '#2e3542' };
  for (const [k, v] of Object.entries(was)) assert.equal(DARK[k], v, k);
});

const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'locales' ? [] : files(path.join(d, e.name))) : /\.(js|css)$/.test(e.name) ? [path.join(d, e.name)] : []));
test('arayüz kodu: tanımsız renk değişkeni, tuvalde var(), koda gömülü durum rengi yok', () => {
  const all = files(SRC).map((f) => [path.relative(SRC, f), fs.readFileSync(f, 'utf8')]);
  const defined = new Set(all.flatMap(([, s]) => [...s.matchAll(/--[a-z][\w-]*(?=['"]?[ ]?[:,])/g)].map((m) => m[0])));
  for (const [f, s] of all) {
    for (const m of s.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(defined.has(m[1]), `${f}: ${m[1]} tanımsız`);
    s.split('\n').forEach((l, i) => {
      assert.ok(!/(strokeStyle|fillStyle)\s*=[^;]*var\(--/.test(l), `${f}:${i + 1} tuval var() kabul etmez`);
      assert.ok(!/<style>[^`]*var\(--/.test(l), `${f}:${i + 1} dışa verilen HTML'de tema değişkeni tanımsızdır`);
      if (/^(ext|ui|text)[\\/]/.test(f) && !/<svg|<text/.test(l)) assert.ok(!/(?<![-\w])color: ?#(c98a00|c0392b|d32f2f|e5484d|2e9d57|d29922|1e8449|7a6fb0|e66)\b/.test(l), `${f}:${i + 1} durum rengi için var(--danger|--warn|--ok|--unchecked)`);
    });
  }
});

test('COLORTHEME kayıttan gelir, saklanır, tuval zeminini değiştirmez', () => {
  globalThis.document = { documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; } }, querySelector: () => ({ setAttribute: (k, v) => { meta[k] = v; } }) };
  assert.equal(T.isLightTheme(), true, 'yeniden başlatınca açık'); T.applyTheme();
  assert.equal(attrs['data-theme'], 'light'); assert.equal(meta.content, T.THEME_COLOR.light);
  let bg = false, seen = 0;
  const ctx = { app: { canvasBg: { get light() { return bg; }, set: (v) => { bg = v; } } } };
  const off = T.onThemeChange(() => seen++);
  SYSVARS.set('COLORTHEME', 0, { ctx });
  assert.equal(attrs['data-theme'], undefined); assert.equal(mem.get('voltcad.theme'), 'dark'); assert.equal(SYSVARS.get('COLORTHEME', ctx), 0);
  SYSVARS.set('COLORTHEME', 1, { ctx }); assert.equal(bg, false); assert.equal(seen, 2);
  SYSVARS.set('VCLIGHTBG', 1, { ctx }); assert.equal(bg, true); assert.equal(SYSVARS.get('VCLIGHTBG', ctx), 1); assert.equal(T.isLightTheme(), true);
  assert.throws(() => SYSVARS.set('COLORTHEME', 2, { ctx }));
  off(); delete globalThis.document;
});

test('eski profil: COLORTHEME çizim zemini olarak okunur; yeni profil olduğu gibi', () => {
  assert.deepEqual(O.cleanValues({ COLORTHEME: 1 }).values, { COLORTHEME: 0, VCLIGHTBG: 1 });
  assert.deepEqual(O.cleanValues({ COLORTHEME: 1, VCLIGHTBG: 0 }).values, { COLORTHEME: 1, VCLIGHTBG: 0 });
  assert.deepEqual(O.cleanValues({ CURSORSIZE: 9 }).values, { CURSORSIZE: 9 });
});

const fake = () => { const c = new Set(), p = {}; return { c, p, classList: { toggle: (k, v) => (v ? c.add(k) : c.delete(k)) }, style: { setProperty: (k, v) => { p[k] = v; } } }; };
test('saydamlık: yalnız çizimin üstündeki palette; üstüne gelince değer normalden az olamaz; tümü kapatılabilir', () => {
  const L = M.defaultLayout();
  A.setAlpha(L, ['props', 'layers'], { a: 40, h: 10 });
  assert.deepEqual(A.alphaOf(L, 'props'), { a: 40, h: 40 }); assert.deepEqual(A.alphaOf(L, 'calc'), { a: 100, h: 100 });
  const e = fake();
  A.paintAlpha(e, L, 'props', true); assert.ok(e.c.has('see')); assert.equal(e.p['--pal-a'], '0.4');
  A.paintAlpha(e, L, 'props', false); assert.ok(!e.c.has('see'), 'yapışık palet opak');
  L.alphaOff = true; A.paintAlpha(e, L, 'props', true); assert.ok(!e.c.has('see'));
  A.setAlpha(L, ['props'], { a: 100, h: 100 }); assert.deepEqual(Object.keys(L.alpha), ['layers']);
  A.setAlpha(L, ['props'], { a: 0, h: 100 }); assert.equal(L.alpha.props.a, A.ALPHA_MIN, 'palet kaybolmaz');
});

test('saydamlık kayıttan süzülerek yüklenir; palet taşınınca ve kapatılınca korunur', () => {
  const known = new Set(['props', 'layers', 'cmd']);
  const raw = { ...M.defaultLayout(), alpha: { props: { a: 50, h: 90 }, layers: { a: 'x' }, yok: { a: 30, h: 30 } }, alphaOff: 'evet' };
  const L = M.normalizeLayout(JSON.parse(JSON.stringify(raw)), { known });
  assert.deepEqual(L.alpha, { props: { a: 50, h: 90 } }); assert.equal(L.alphaOff, false);
  assert.deepEqual(M.normalizeLayout({ ...raw, alpha: [1] }, { known }).alpha, {});
  M.place(L, ['props'], { type: 'float', rect: { x: 1, y: 1, w: 300, h: 300 } }); M.closePalette(L, 'props'); M.openPalette(L, 'props');
  assert.equal(A.alphaOf(L, 'props').a, 50);
});

test('soluk satırlar: açık temada opaklık sınırıyla da yazı en az 4,5:1; kodda sınırsız soluk satır yok', () => {
  const o = Math.max(0.5, +LIGHT['dim-min']);
  for (const b of ['bg', 'bg2', 'bg3']) assert.ok(ratio(mix(rgb(LIGHT.fg), o, rgb(LIGHT[b])), rgb(LIGHT[b])) >= 4.5, b);
  assert.equal(+DARK['dim-min'], 0, 'koyu görünüm değişmez');
  for (const f of files(SRC)) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /style\.opacity = [^\n;]*\? ?'0?\.\d+' : ''/,path.relative(SRC, f));
  for (const f of files(path.join(SRC, 'ext'))) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /style: [^\n]*opacity:\.(5|55|6|65)\b/, path.relative(SRC, f));
});

test('grafik yazıları iki zeminde de okunur', async () => {
  const { inkOn } = await import('../src/chartink.js');
  const { tccSvg } = await import('../src/selectivity.js');
  const { agingChartSvg, simulateCycle, SAMPLE_PROFILE } = await import('../src/net/txaging.js');
  assert.equal(inkOn('#000000', '#ffffff'), '#000000'); assert.equal(inkOn('var(--x)', '#ffffff'), 'var(--x)');
  const six = (c) => (c.length === 4 ? c.replace(/[0-9a-f]/g, '$&$&') : c);
  const inks = (svg) => [...svg.matchAll(/<(?:text|tspan)[^>]* fill="(#[0-9a-f]+)"/g)].map((m) => six(m[1]));
  const items = [{ dev: { kind: 'MCB', curve: 'B', In: 16 }, label: 'B16', color: '#58a6ff' }, { dev: { kind: 'MCCB', In: 160, Ii: 1000 }, label: 'M', color: '#f78166' }];
  const r = simulateCycle({ profile: SAMPLE_PROFILE, ambient: 25, params: { cooling: 'DIST', R: 6, dThetaOr: 55, dThetaHr: 23 }, trafoClass: 'dist', loading: 'normal' });
  for (const dark of [false, true]) {
    const tcc = inks(tccSvg(items, { Ik: 6000, dark })); assert.ok(tcc.length > 10);
    for (const c of tcc) assert.ok(ratio(rgb(c), rgb(dark ? '#0d1117' : '#ffffff')) >= 4.5, `tcc ${dark} ${c}`);
    const age = inks(agingChartSvg(r, { dark })); assert.ok(age.length > 10);
    for (const c of age) assert.ok(ratio(rgb(c), rgb(dark ? DARK.bg2 : LIGHT.bg2)) >= 4.5, `yaşlanma ${dark} ${c}`);
  }
});

test('saydamlık penceresinin yerini başka pencere alırsa önizleme geri alınabilsin diye söz null ile çözülür', async () => {
  const mk = (tag, p = {}, ...k) => ({ tag, ...p, k, addEventListener() {}, append() {} });
  const form = { isConnected: true, append() {} };
  const p = A.alphaDialog({ h: mk, openDlg: (build) => new Promise((res) => { build(form, res, () => {}); }), name: 'x', value: { a: 50, h: 100 }, off: false, preview() {} });
  form.isConnected = false;
  assert.equal(await p, null);
});

test('seçili satırda durum renkleri ve soluk yazı iki temada da en az 4,5:1; satır içi --sel zeminleri kurala girer', () => {
  const names = ['muted', 'danger', 'warn', 'dimfail', 'unchecked'];
  for (const [name, V] of [['koyu', DARK], ['açık', LIGHT]]) {
    const beds = { palet: mix(rgb(V.accent), 0.24, rgb(V.bg2)), pencere: mix(rgb(V.accent), 0.24, rgb(V.bg)), tablo: mix([74, 140, 255], 0.22, rgb(V.bg)), değişmiş: mix([255, 196, 0], 0.16, rgb(V.bg)) };
    for (const [k, b] of Object.entries(beds)) for (const f of names) assert.ok(ratio(rgb(V[f + '-sel']), b) >= 4.5, `${name} ${k} ${f} ${ratio(rgb(V[f + '-sel']), b).toFixed(2)}`);
  }
  const rule = css.split('}').find((r) => r.includes('tr[aria-selected="true"]'));
  assert.ok(rule.includes('[style*="var(--sel"]') && rule.includes('.vg-c.s,'));
  assert.ok(rule.includes('.vg-c.ed,'), 'değiştirilmiş hücrede hatalı formül');
  for (const V of [DARK, LIGHT]) for (const f of names.slice(1)) assert.ok(ratio(rgb(V[f + '-sel']), mix([160, 170, 120], 0.35, rgb(V.bg))) >= 4.5, 'değişmiş ve seçili hücre ' + f);
  for (const f of names) assert.ok(rule.includes(`--${f}: var(--${f}-sel)`), f);
});

test('blok seçicide seçili (mavi) düğmedeki önizleme düğmenin yazı rengini alır', () => {
  assert.ok(ratio(rgb(LIGHT.fg), rgb(LIGHT.primary)) < 4.5, 'tema yazısı mavi düğmede okunmaz');
  assert.match(fs.readFileSync(path.join(SRC, 'ext/blocks.js'), 'utf8'), /class: 'vc-blk-prev', style: `[^`]*color:inherit`/);
});
