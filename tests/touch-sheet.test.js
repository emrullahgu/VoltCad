// Dokunmatik kabuk (dokunmatik-kabuk): alt sayfa durum makinesi, klavye payı, düzen kipi, ≥ 44 px hedefler, CSS kapsamı.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DETENTS, MIN_TARGET_PX, SHEET_DEFAULTS, detentHeights, createSheet, sheetHeight, sheetReducer, snapDetent, rubberBand,
  createVelocityTracker, keyboardInset, isKeyboardOpen, layoutMode, resolveTouchUi, auditTargets, sheetSpace,
  revealEvent, createActivationGuard,
} from '../src/touch/sheet.js';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const run = (s, ...evs) => evs.reduce((a, e) => sheetReducer(a, e), s);

// ------------------------------------------------------------------ tutunma noktaları

test('detentHeights: 3 nokta, monoton ve alanla sınırlı', () => {
  assert.deepEqual(DETENTS, ['peek', 'half', 'full']);
  const h = detentHeights(600);
  assert.deepEqual(h, { peek: 96, half: 300, full: 600 });
  // çok küçük alan: peek ≤ half ≤ full ≤ space
  const s = detentHeights(80);
  assert.ok(s.peek <= s.half && s.half <= s.full && s.full <= 80);
  assert.deepEqual(detentHeights(0), { peek: 0, half: 0, full: 0 });
  assert.deepEqual(detentHeights(NaN), { peek: 0, half: 0, full: 0 });
  // oran ve mutlak değer karışık ayar
  assert.deepEqual(detentHeights(1000, { peek: 0.1, half: 400, full: 0.9 }), { peek: 100, half: 400, full: 900 });
  assert.ok(SHEET_DEFAULTS.peek >= 2 * MIN_TARGET_PX, 'peek tutamak + sekme şeridini (2 × 44 px) gösterir');
});

test('durum makinesi: aç / kapat / döngü / adım 3 noktada çalışır', () => {
  let s = createSheet(600);
  assert.equal(s.open, false);
  assert.equal(sheetHeight(s), 0);
  s = run(s, { type: 'open' });
  assert.equal(s.detent, 'half'); assert.equal(sheetHeight(s), 300);
  s = run(s, { type: 'cycle' }); assert.equal(s.detent, 'full'); assert.equal(sheetHeight(s), 600);
  s = run(s, { type: 'cycle' }); assert.equal(s.detent, 'peek'); assert.equal(sheetHeight(s), 96);
  s = run(s, { type: 'cycle' }); assert.equal(s.detent, 'half');
  // adım: ↑ büyüt, ↓ küçült; peek'ten ↓ kapatır
  s = run(s, { type: 'step', dir: 1 }); assert.equal(s.detent, 'full');
  s = run(s, { type: 'step', dir: 1 }); assert.equal(s.detent, 'full', 'tam üstünde kalır');
  s = run(s, { type: 'step', dir: -1 }, { type: 'step', dir: -1 }); assert.equal(s.detent, 'peek');
  s = run(s, { type: 'step', dir: -1 }); assert.equal(s.open, false);
  s = run(s, { type: 'step', dir: 1 }); assert.equal(s.open, true); assert.equal(s.detent, 'peek');
  s = run(s, { type: 'toggle' }); assert.equal(s.open, false);
  s = run(s, { type: 'snap', detent: 'full' }); assert.equal(s.open, true); assert.equal(s.detent, 'full');
  s = run(s, { type: 'snap', detent: 'closed' }); assert.equal(s.open, false);
  const same = run(s, { type: 'snap', detent: 'yok' }); assert.equal(same, s, 'geçersiz nokta yok sayılır');
  assert.equal(sheetReducer(s, { type: 'bilinmeyen' }), s);
  s = run(s, { type: 'open', detent: 'peek' }); assert.equal(s.detent, 'peek');
});

test('durum makinesi saf: girdi değiştirilmez', () => {
  const s0 = createSheet(600);
  const frozen = JSON.stringify(s0);
  run(s0, { type: 'open' }, { type: 'dragStart', y: 500 }, { type: 'dragMove', y: 300 }, { type: 'dragEnd', y: 300, vy: 0 });
  assert.equal(JSON.stringify(s0), frozen);
});

test('sürükleme: parmağı izler, bırakınca en yakın noktaya oturur', () => {
  let s = run(createSheet(600), { type: 'open' }); // half = 300
  s = run(s, { type: 'dragStart', y: 400 });
  assert.equal(sheetHeight(s), 300);
  s = run(s, { type: 'dragMove', y: 250 }); // 150 px yukarı → 450
  assert.equal(sheetHeight(s), 450);
  s = run(s, { type: 'dragMove', y: 170 }); // 530
  s = run(s, { type: 'dragEnd', y: 170, vy: 0 });
  assert.equal(s.drag, null); assert.equal(s.detent, 'full');
  // aşağı yavaş sürükle: 600 → 150 → peek (96) en yakın
  s = run(s, { type: 'dragStart', y: 100 }, { type: 'dragMove', y: 550 }, { type: 'dragEnd', y: 550, vy: 0.1 });
  assert.equal(s.open, true); assert.equal(s.detent, 'peek');
  // peek'in yarısının altına → kapanır
  s = run(s, { type: 'dragStart', y: 500 }, { type: 'dragEnd', y: 560, vy: 0 });
  assert.equal(s.open, false);
});

test('fırlatma: hız yönü kazanır; aşağı fırlatma peek altından kapatır', () => {
  const H = detentHeights(600);
  assert.equal(snapDetent(H, 310, -1), 'full', 'half üstünden yukarı fırlat → full');
  assert.equal(snapDetent(H, 290, -1), 'half', 'half altından yukarı fırlat → half');
  assert.equal(snapDetent(H, 590, 1), 'half');
  assert.equal(snapDetent(H, 280, 1), 'peek');
  assert.equal(snapDetent(H, 90, 1), 'closed');
  assert.equal(snapDetent(H, 700, -2), 'full');
  // hız eşiğin altında → en yakın
  assert.equal(snapDetent(H, 420, 0.3), 'half');
  assert.equal(snapDetent(H, 460, -0.3), 'full');
  assert.equal(snapDetent(H, 40, 0), 'closed');
  // durum makinesi üzerinden: küçük hareket + yüksek hız
  let s = run(createSheet(600), { type: 'open' }, { type: 'dragStart', y: 400 }, { type: 'dragMove', y: 380 });
  s = run(s, { type: 'dragEnd', y: 380, vy: -1.2 });
  assert.equal(s.detent, 'full');
});

test('dokunma (< 8 px hareket) döngü yapar; iptal eski noktada bırakır', () => {
  let s = run(createSheet(600), { type: 'open' });
  s = run(s, { type: 'dragStart', y: 400 }, { type: 'dragMove', y: 404 }, { type: 'dragEnd', y: 403, vy: 0 });
  assert.equal(s.detent, 'full', 'tutamağa dokunma = sonraki nokta (WCAG 2.5.7 sürüklemesiz alternatif)');
  s = run(s, { type: 'dragStart', y: 100 }, { type: 'dragMove', y: 400 }, { type: 'dragCancel' });
  assert.equal(s.detent, 'full'); assert.equal(s.drag, null); assert.equal(sheetHeight(s), 600);
  // sürüklemesiz olaylar yok sayılır
  const s2 = run(createSheet(600), { type: 'dragMove', y: 3 });
  assert.equal(s2.drag, null);
  assert.equal(sheetReducer(s2, { type: 'dragEnd', y: 3 }), s2);
  assert.equal(sheetReducer(s2, { type: 'dragCancel' }), s2);
});

test('lastik bant: sınır dışı sürükleme dirençli; yeniden boyutlanma sürüklemeyi sınırlar', () => {
  const H = detentHeights(600);
  assert.equal(rubberBand(300, H), 300);
  assert.equal(rubberBand(700, H), 625);
  assert.equal(rubberBand(-40, H), -10);
  let s = run(createSheet(600), { type: 'open', detent: 'full' }, { type: 'dragStart', y: 100 }, { type: 'dragMove', y: 0 });
  assert.equal(sheetHeight(s), 625);
  s = run(s, { type: 'resize', space: 400 });
  assert.equal(sheetHeight(s), 400);
  s = run(s, { type: 'dragEnd', vy: 0 });
  assert.equal(s.detent, 'full'); assert.equal(sheetHeight(s), 400, 'yön değişiminde (resize) noktalar yeniden hesaplanır');
});

test('hız ölçer: son pencere içinden px/ms', () => {
  const v = createVelocityTracker(100);
  assert.equal(v.velocity(), 0);
  v.push(0, 0); v.push(50, 50); v.push(100, 100);
  assert.equal(v.velocity(), 1);
  v.push(400, 100); // eski örnekler düşer, son iki örnek: (100,100)→(400,100)
  assert.equal(v.velocity(), 0);
  v.push(NaN, 5);
  v.reset(); assert.equal(v.velocity(), 0);
  v.push(10, 300); v.push(30, 260);
  assert.equal(v.velocity(), -2);
});

// ------------------------------------------------------------------ VisualViewport / klavye

test('keyboardInset: resizes-visual (iOS Safari, Android Chrome ≥ 108 varsayılanı), resizes-content, yakınlaştırma, kaydırma', () => {
  // resizes-visual: yalnız görünür alan küçülür, innerHeight değişmez (iOS Safari ve Chrome ≥ 108'in Android varsayılanı).
  // iPhone 12: innerHeight 844, klavye açık görünür 507
  assert.equal(keyboardInset(844, { height: 507, offsetTop: 0, scale: 1 }), 337);
  // iOS sayfayı kaydırmışsa görünür alanın üstü kayar: pay azalır
  assert.equal(keyboardInset(844, { height: 507, offsetTop: 337, scale: 1 }), 0);
  assert.equal(keyboardInset(844, { height: 507, offsetTop: 100, scale: 1 }), 237);
  // resizes-content (viewport meta interactive-widget=resizes-content ya da Chrome < 108): innerHeight de küçülür → pay 0
  assert.equal(keyboardInset(500, { height: 500, offsetTop: 0, scale: 1 }), 0);
  // iki parmakla yakınlaştırma: görünür alan küçük ama klavye yok
  assert.equal(keyboardInset(844, { height: 400, offsetTop: 0, scale: 2 }), 0);
  // VisualViewport desteklenmiyor
  assert.equal(keyboardInset(844, null), 0);
  assert.equal(keyboardInset(NaN, { height: 1 }), 0);
  assert.equal(isKeyboardOpen(337), true);
  assert.equal(isKeyboardOpen(60), false, 'adres çubuğu daralması klavye sayılmaz');
  // klavye payı alt sayfa alanından düşülür
  assert.equal(sheetSpace({ viewportHeight: 844, topbar: 50, bottom: 80, keyboard: 337 }), 377);
  assert.equal(sheetSpace({ viewportHeight: 100, topbar: 50, bottom: 80 }), 0);
});

test('layoutMode ve dokunmatik tercih', () => {
  assert.equal(layoutMode({ width: 390, height: 844 }), 'phone');
  assert.equal(layoutMode({ width: 560 }), 'phone');
  assert.equal(layoutMode({ width: 561 }), 'tablet');
  assert.equal(layoutMode({ width: 820, height: 1180 }), 'tablet');
  assert.equal(layoutMode({ width: 900 }), 'tablet');
  assert.equal(layoutMode({ width: 901 }), 'desktop');
  assert.equal(layoutMode({ width: 1920, height: 1080 }), 'desktop');
  assert.equal(layoutMode(), 'desktop');
  assert.equal(resolveTouchUi(0, true), true);
  assert.equal(resolveTouchUi(0, false), false, 'masaüstünde fare: dokunmatik kurallar uygulanmaz');
  assert.equal(resolveTouchUi(1, false), true);
  assert.equal(resolveTouchUi(2, true), false);
  assert.equal(resolveTouchUi(undefined, true), true);
});

test('auditTargets: ≥ 44 px; görünmeyenler atlanır', () => {
  assert.equal(MIN_TARGET_PX, 44);
  const r = auditTargets([{ id: 'a', w: 44, h: 44 }, { id: 'b', w: 38, h: 36 }, { id: 'c', w: 0, h: 0 }, { id: 'd', w: 120, h: 43.6 }, { id: 'e', w: 44, h: 20 }]);
  assert.equal(r.checked, 4);
  assert.deepEqual(r.fails.map((f) => f.id), ['b', 'e']);
  assert.equal(r.ok, false);
  assert.equal(auditTargets([]).ok, true);
  assert.equal(auditTargets(null).checked, 0);
  assert.equal(auditTargets([{ id: 'x', w: 30, h: 30 }], 24).ok, true, 'WCAG 2.5.8 (AA, 24 px) eşiği de sınanabilir');
});

// ------------------------------------------------------------------ CSS: taşıma, güvenli alan, masaüstü değişmezliği

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** Üst düzey blokları ayıkla: [{prelude, body}] (iç içe @media gövdesi düz metin) */
function topBlocks(css) {
  const out = [];
  let i = 0, depth = 0, start = 0, prelude = '';
  const src = stripComments(css);
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '{') { if (depth === 0) { prelude = src.slice(start, i).trim(); start = i + 1; } depth++; }
    else if (c === '}') { depth--; if (depth === 0) { out.push({ prelude, body: src.slice(start, i) }); start = i + 1; } }
  }
  return out;
}
/** Bir gövdedeki kuralları: [{sel, decl}] */
function rules(body) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(body))) out.push({ sel: m[1].trim(), decl: m[2] });
  return out;
}

const ORIGINAL_900 = `  .workspace { grid-template-columns: auto 1fr; }
  .panel { position: fixed; right: 0; top: 46px; bottom: 74px; width: min(320px, 88vw); z-index: 20; transform: translateX(105%); transition: transform .2s; box-shadow: -10px 0 30px rgba(0,0,0,.5); }
  .panel.open { transform: none; }
  .tbtn span.lbl { display: none; }
  .download-btn span { display: none; }
  .status #stSnap, .status .file { display: none; }
  .bottom { grid-template-columns: 1fr; gap: 3px; }`;
const ORIGINAL_560 = `  .toolbar { position: fixed; left: 0; right: 0; bottom: 74px; flex-direction: row; overflow-x: auto; z-index: 15; border-right: 0; border-top: 1px solid var(--line); padding: 4px 16px; }
  .toolbar .sep { width: 1px; height: auto; margin: 2px 4px; }
  .workspace { grid-template-columns: 1fr; }
  .canvas-wrap { margin-bottom: 46px; }
  .brand small { display: none; }`;

test('style.css: 900/560 px temel blokları yerinde ve birebir (statik yüklenir); touch.css onları kopyalamaz', () => {
  // JS gelmeden (yavaş bağlantı) ya da ana paket yüklenemezse de dar ekran düzeni style.css'ten çalışmalı.
  const style = read('src/style.css');
  const touch = stripComments(read('src/touch/touch.css'));
  assert.ok(style.includes(`/* Mobil */\n@media (max-width: 900px) {\n${ORIGINAL_900}\n}\n@media (max-width: 560px) {\n${ORIGINAL_560}\n}\n@media print`), '900/560 px blokları main ile aynı yerde');
  assert.ok(style.includes('@media (max-width: 560px) { .toolbar { display: flex; } .toolbar .sep { width: 1px; height: auto; } }'));
  const touchLines = new Set(touch.split('\n').map((l) => l.trim()));
  for (const line of [...ORIGINAL_900.split('\n'), ...ORIGINAL_560.split('\n')]) assert.ok(!touchLines.has(line.trim()), `touch.css temel kuralı yinelemez: ${line.trim()}`);
  assert.doesNotMatch(touch, /translateX\(105%\)/);
});

test('touch.css: RTL çekmecede güvenli alan payı dış (sol) kenarda', () => {
  const css = stripComments(read('src/touch/touch.css'));
  // rtl-overrides çekmeceyi sola alır; sağ pay sıfırlanır, sol güvenli alan eklenir
  assert.match(read('index.html'), /\[dir="rtl"\] \.panel \{ right: auto; left: 0;/);
  assert.match(css, /\[dir="rtl"\] body\.lay-tablet \.panel \{ padding-right: 0; padding-left: env\(safe-area-inset-left, 0px\); \}/);
});

test('touch.css: env(safe-area-inset-*) dört kenarda uygulanır', () => {
  const css = stripComments(read('src/touch/touch.css'));
  for (const side of ['top', 'bottom', 'left', 'right']) assert.match(css, new RegExp(`env\\(safe-area-inset-${side}`), side);
  // index.html viewport-fit=cover taşır (env() ancak o zaman sıfırdan farklı olur)
  assert.match(read('index.html'), /viewport-fit=cover/);
  // klavye payı ve alt sayfa yüksekliği değişkenleri
  assert.match(css, /var\(--kb-inset/);
  assert.match(css, /var\(--sheet-h/);
});

test('touch.css masaüstü değişmezliği: her kural dar düzen medyasında ya da touchui sınıflarıyla kapsamlı', () => {
  const allowedTop = /^(body\.(touch-ui|sheet-mode|lay-tablet|lay-phone|kb-open|sheet-dragging|panel-open)\b|\.touch-scrim|\.sheet-handle)/;
  for (const { prelude, body } of topBlocks(read('src/touch/touch.css'))) {
    if (prelude.startsWith('@media')) {
      assert.match(prelude, /max-width:\s*(900|560)px|prefers-reduced-motion/, `beklenmeyen medya: ${prelude}`);
      continue;
    }
    for (const part of prelude.split(',').map((x) => x.trim())) {
      assert.match(part, allowedTop, `kapsamsız kural masaüstünü değiştirir: ${part}`);
      // touchui'nin oluşturduğu öğeler varsayılan olarak gizli
      if (/^\.(touch-scrim|sheet-handle)$/.test(part)) assert.match(body, /display:\s*none/, part);
    }
  }
});

test('touch.css: body.touch-ui kurallarındaki dokunma hedefleri ≥ 44 px', () => {
  const css = stripComments(read('src/touch/touch.css'));
  const ignore = /(svg|\.chk input)$/; // simge ve onay kutusu kendisi hedef değil (etiket satırı 44 px)
  const req = ['.tool', '.tbtn', '.icon-btn', '.tab', '.ltab', '.btn', '.lbtn', '.swatch', '.menu-list button', '.find-results button', '.ac-item'];
  const seen = new Set();
  for (const { sel, decl } of rules(css)) {
    for (const part of sel.split(',').map((x) => x.trim())) {
      if (!part.startsWith('body.touch-ui ') || ignore.test(part)) continue;
      for (const m of decl.matchAll(/(?:^|;)\s*(min-height|min-width|height|width)\s*:\s*(\d+(?:\.\d+)?)px/g)) {
        assert.ok(Number(m[2]) >= 44, `${part} { ${m[1]}: ${m[2]}px } < 44`);
      }
      const target = part.slice('body.touch-ui '.length);
      if (/(min-height|height)\s*:\s*(4[4-9]|[5-9]\d)px/.test(decl)) seen.add(target);
    }
  }
  for (const r of req) assert.ok(seen.has(r), `hedef yüksekliği tanımlı değil: ${r}`);
  // araç çubuğu ızgara sütunu da 44 px
  assert.match(css, /body\.touch-ui \.toolbar \{ grid-template-columns: repeat\(2, 44px\)/);
});

test('touchui.js DOM olmadan (node) yüklenir ve komutları kaydeder', async () => {
  const { registry } = await import('../src/ext-api.js');
  await import('../src/ext/touchui.js');
  assert.equal(registry.commands.DOKUNMATIK, 'touchui');
  assert.equal(registry.commands.TOUCHUI, 'touchui');
  assert.equal(registry.commands.DOKUNHEDEF, 'touchaudit');
  assert.equal(registry.commands.TOUCHAUDIT, 'touchaudit');
  assert.equal(typeof registry.actions.touchui, 'function');
  const { getSysvar } = await import('../src/ext-api.js');
  assert.equal(getSysvar('VCTOUCHUI'), 0);
});

// ------------------------------------------------------------------ sekme değişimi ve erişilebilir etkinleştirme

test('revealEvent: küçük noktada sekme değişimi sayfayı yarıma açar', () => {
  let s = run(createSheet(600), { type: 'open', detent: 'peek' });
  assert.equal(s.detent, 'peek');
  const ev = revealEvent({ mode: 'phone', open: s.open, detent: s.detent });
  assert.deepEqual(ev, { type: 'snap', detent: 'half' });
  s = sheetReducer(s, ev);
  assert.equal(s.open, true);
  assert.equal(s.detent, 'half', 'sekme değişiminden sonra sayfa yarımda');
  // yarım/tam, kapalı, tablet/masaüstü: değişmez
  assert.equal(revealEvent({ mode: 'phone', open: true, detent: 'half' }), null);
  assert.equal(revealEvent({ mode: 'phone', open: true, detent: 'full' }), null);
  assert.equal(revealEvent({ mode: 'phone', open: false, detent: 'peek' }), null);
  assert.equal(revealEvent({ mode: 'tablet', open: true, detent: 'peek' }), null);
  assert.equal(revealEvent(), null);
});

test('createActivationGuard: işaretçi dokunmasından sonraki click yutulur, işaretçisiz click (klavye, ekran okuyucu) etkinleştirir', () => {
  const g = createActivationGuard(700);
  // klavye / VoiceOver / TalkBack / Switch Control: pointerdown-up yok, detail ≥ 1 olabilir
  assert.equal(g.shouldActivate(1000), true);
  assert.equal(g.shouldActivate(1001), true);
  // parmak dokunması: pointerup (dragEnd döngüyü çalıştırdı) → ardından gelen click yutulur, yalnız bir kez
  g.pointerHandled(2000);
  assert.equal(g.shouldActivate(2010), false);
  assert.equal(g.shouldActivate(2020), true);
  // pointerup'tan çok sonra gelen click (ör. sürükleme dışarıda bitti, click gelmedi) etkinleştirir
  g.pointerHandled(3000);
  assert.equal(g.shouldActivate(5000), true);
  // zaman damgası yoksa güvenli taraf: işaretçiden sonra yut
  g.pointerHandled(6000);
  assert.equal(g.shouldActivate(undefined), false);
  assert.equal(g.shouldActivate(undefined), true);
});
