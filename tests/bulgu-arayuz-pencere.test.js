// Pencereler: yan kutuda Enter, yeniden çizimde klavye odağı, LISP penceresinden kalan Esc, vazgeçme yolları, sanal listenin kapanışı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup, settle, El } from './_diyalog.js';
import { panelDialog, initPanelUI } from '../src/ui/panel-ui.js';
import { examplePanel, computeProject } from '../src/panel.js';

const kabarcik = (el, k) => { for (let x = el.parentNode; x; x = x.parentNode) for (const f of [...(x.ls[k] || [])]) f({ type: k, target: el }); };
const focus0 = El.prototype.focus;
El.prototype.focus = function () { if (document.activeElement === this) return; focus0.call(this); kabarcik(this, 'focusin'); };
Object.assign(El.prototype, { setSelectionRange() {}, setRangeText() {} });
const fire0 = El.prototype.fire; // sahte DOM on… özelliklerini çağırmaz
El.prototype.fire = function (ty, o) { const r = fire0.call(this, ty, o); this['on' + ty]?.(r); return r; };
const { createDialogs } = await import('../src/ui/dialogs.js');
const { installDialogKeys } = await import('../src/ui/focus.js');
const { openTableStyles } = await import('../src/ui/tablestyle.js');
const { openTableEditor } = await import('../src/ui/tableeditor.js');
const { newTable } = await import('../src/table/model.js');
const { defaultTableStyle } = await import('../src/table/model.js');
const { createVirtList } = await import('../src/ui/virtlist.js');
const { createContentGrid } = await import('../src/ui/content-grid.js');
const { h } = await import('./_dom.js');
const { CadDocument } = await import('../src/document.js');

/** Gerçek pencere kodu (openDlg + pencere tuşları) */
function pencere() {
  const H = setup(), dlg = document.querySelector('#dlg');
  document.createElementNS = (_, t) => new El(t);
  dlg.open = false; dlg.showModal = () => { dlg.open = true; }; dlg.close = () => { if (!dlg.open) return; dlg.open = false; setTimeout(() => dlg.onclose?.(), 0); };
  installDialogKeys(dlg);
  const D = createDialogs(h, () => dlg);
  Object.assign(H, { openDlg: D.openDlg, confirm: D.confirmDialog });
  return { H, dlg, btn: (s) => dlg.querySelectorAll('button').find((b) => b.textContent === s), esc: () => { const e = { defaultPrevented: false, preventDefault() { e.defaultPrevented = true; } }; dlg.oncancel?.(e); for (const f of dlg.ls.cancel || []) f(e); if (!e.defaultPrevented) dlg.close(); return e; } };
}
const enter = (el) => { el.focus(); return el.fire('keydown', { key: 'Enter' }); };

test('TABLESTYLE: stil adında Enter yeni stili oluşturur, pencere kapanmaz', async () => {
  const { H, dlg, btn } = pencere(); let out;
  openTableStyles(H, { cur: 'Standard', tbl: { Standard: defaultTableStyle('Standard', 1) } }).then((v) => { out = v; });
  const ad = dlg.querySelectorAll('input').find((x) => x.getAttribute('aria-label') === 'Stil adı');
  ad.value = 'Pano'; enter(ad); await settle();
  assert.equal(dlg.open, true); btn('Tamam').click(); await settle();
  assert.deepEqual(Object.keys(out.tbl).sort(), ['Pano', 'Standard']);
});

test('DIMSTYLE: stil adında Enter yeni stili oluşturur, pencere kapanmaz', async () => {
  const { H, dlg } = pencere(), { dimStyleManager } = await import('../src/ext/dimstyle.js');
  Object.assign(H.editor, { r: H.renderer }); dimStyleManager(H.editor);
  const ad = dlg.querySelectorAll('input').find((x) => x.getAttribute('placeholder') === 'Stil adı');
  ad.value = 'PLAN'; enter(ad); await settle();
  assert.equal(dlg.open, true); assert.ok(dlg.querySelectorAll('option').some((o) => o.value === 'PLAN'));
});

test('TABLESTYLE: alan değişince odak kaybolmaz, Tab ve fareyle gidilen alana geçer', async () => {
  const { H, dlg } = pencere();
  openTableStyles(H, { cur: 'Standard', tbl: { Standard: defaultTableStyle('Standard', 1) } });
  const num = (i) => dlg.querySelectorAll('input').filter((x) => x.getAttribute('type') === 'number')[i];
  let a = num(0); a.focus(); a.value = '3'; a.fire('keydown', { key: 'Tab' }); a.fire('change');
  assert.ok(!a.isConnected); assert.ok(document.activeElement === num(1), 'Tab');
  a = num(1); a.value = '4'; num(0).fire('pointerdown'); a.fire('change'); assert.ok(document.activeElement === num(0), 'fare');
  const s = () => dlg.querySelectorAll('select')[1]; s().focus(); s().value = '1'; s().fire('change'); assert.ok(document.activeElement === s(), 'ok tuşu');
});

function pano() {
  const k = pencere(), pn = examplePanel(); let project = { list: [pn], cur: 0, source: null };
  initPanelUI({ get project() { return project; }, get current() { return project.list[project.cur]; }, set current(p) { project.cur = project.list.indexOf(p); }, save() {}, setProject: (p) => { project = p; }, projectResult: (p) => computeProject(project.list, project.source).get(p.name), descendants: () => new Set(), confirm: k.H.confirm, saveBlob() {} });
  return { ...k, pn, project: () => project };
}
const satir = (dlg, i) => dlg.querySelectorAll('.panel-table tr')[i + 1].querySelectorAll('input,select');

test('PANO: kablo adı, faz ve kesit değişince odak gidilen alanda kalır; pencere başındaki alana da geçilir', async () => {
  const { dlg, pn } = pano(); panelDialog(); await settle();
  const alan = (i, f) => satir(dlg, i).findIndex(f), kablo = alan(1, (x) => x.value === pn.circuits[1].cable);
  let a = satir(dlg, 1)[kablo]; a.focus(); a.value = 'NYM 3x4'; a.fire('keydown', { key: 'Tab' }); a.fire('change');
  assert.ok(!a.isConnected); assert.ok(document.activeElement === satir(dlg, 1)[kablo + 1], 'Tab');
  a = satir(dlg, 1)[kablo]; a.focus(); a.value = 'NYM 3x6'; satir(dlg, 2)[1].fire('pointerdown'); a.fire('change'); assert.ok(document.activeElement === satir(dlg, 2)[1], 'fare');
  for (const n of [2, 3]) { const s = satir(dlg, 1)[n]; s.focus(); s.fire('change'); assert.ok(document.activeElement === satir(dlg, 1)[n], 'ok tuşu ' + n); }
  a = satir(dlg, 1)[kablo]; a.focus(); a.value = 'NYM 3x10'; const ks = dlg.querySelectorAll('input')[1]; ks.fire('pointerdown'); a.fire('change'); assert.ok(document.activeElement === ks, 'üstteki alan');
});

test('PANO: Sıfırla sorusunda Vazgeç pano penceresine döner; Evet sıfırlar', async () => {
  const { dlg, btn, pn, project } = pano(); panelDialog(); await settle();
  btn('Sıfırla').click(); await settle(); await new Promise((r) => setTimeout(r, 5)); assert.ok(btn('Evet')); btn('Vazgeç').click();
  await new Promise((r) => setTimeout(r, 5)); assert.equal(dlg.open, true); assert.ok(dlg.querySelector('.panel-table')); assert.ok(dlg.classList.contains('wide'));
  btn('Kapat').click(); await new Promise((r) => setTimeout(r, 5)); assert.equal(dlg.classList.contains('wide'), false, 'geniş pencere sınıfı kalmaz');
  panelDialog(); await settle(); btn('Sıfırla').click(); await settle(); btn('Evet').click(); await new Promise((r) => setTimeout(r, 5));
  assert.ok(dlg.querySelector('.panel-table')); assert.ok(project().list[0] !== pn);
});

test('LISP penceresinden kalan Esc işleyicisi sonraki pencereyi engellemez', async () => {
  const { H, dlg, esc } = pencere(); let lisp = 0, out;
  dlg.oncancel = (e) => { e.preventDefault(); lisp++; };
  H.openDlg((f) => { f.append(h('h2', {}, 'X')); }).then((v) => { out = v; });
  esc(); await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([lisp, dlg.open, out], [0, false, null]);
  assert.match(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /closed = true; c\.ui = null; dlg\.oncancel = null;/);
});

test('pencere içinden sorulan onaydan sonra pencere yazılanlarla geri gelir ve yine yanıtlanır', async () => {
  const { H, dlg, btn, esc } = pencere(), bekle = () => new Promise((r) => setTimeout(r, 5)), oncancel = () => {}; let out;
  H.openDlg((f, resolve, close) => { const i = h('input', {}); f.append(h('h2', {}, 'ANA'), i, h('button', { type: 'button', onclick: () => { resolve(i.value); close(); } }, 'Bitir')); }).then((v) => { out = v; });
  dlg.oncancel = oncancel; const kutu = dlg.querySelector('input'); kutu.focus(); kutu.value = 'yazılan';
  for (const son of ['Evet', 'Vazgeç', 'Esc']) {
    const q = H.confirm('Sil', '?', 'Evet'); assert.ok(!btn('Bitir')); if (son === 'Esc') esc(); else btn(son).click();
    assert.equal(await q, son === 'Evet'); await bekle();
    assert.equal(dlg.open, true); assert.ok(btn('Bitir'), son); assert.ok(document.activeElement === kutu); assert.ok(dlg.oncancel === oncancel); assert.equal(out, undefined);
  }
  btn('Bitir').click(); await bekle(); assert.deepEqual([out, dlg.open], ['yazılan', false]);
  const { abortable } = await import('../src/ui/dialogs.js'); let a = 'bekliyor';
  abortable(H.openDlg)((f) => { f.append(h('h2', {}, 'A')); }).then((v) => { a = v; });
  const q = H.confirm('B', '?', 'Evet'); await new Promise((r) => setTimeout(r, 150)); assert.equal(a, 'bekliyor', 'soru sürerken düşmez'); btn('Vazgeç').click(); await q; esc(); await bekle(); assert.equal(a, null);
});

test('TABLEDIT: hücreye yazılıp onaylanmamış değişiklikte İptal önce uyarır', async () => {
  const { H, dlg, btn } = pencere(), doc = new CadDocument(); let out = 0;
  openTableEditor(H, doc, newTable({ rows: 2, cols: 2 })).then((v) => { out = v; });
  const kutu = dlg.querySelectorAll('textarea').find((x) => x.getAttribute('aria-label') === 'Hücre içeriği');
  kutu.focus(); kutu.fire('focus'); kutu.value = 'yeni'; btn('İptal').click(); await settle();
  assert.equal(dlg.open, true); assert.match(dlg.querySelector('.tbl-msg').textContent, /Kaydedilmemiş/);
  btn('İptal').click(); await new Promise((r) => setTimeout(r, 5)); assert.equal(out, null);
});

test('kapatılan sanal liste kaydırma ve bekleyen çizimle yeniden canlanmaz', async () => {
  setup(); const kap = new El('div'); document.body.append(kap); let items = Array.from({ length: 50 }, (_, i) => i);
  const vl = createVirtList(kap, { rowH: 20, render: (i) => { if (items[i] == null) throw new TypeError('öğe yok'); return new El('i'); } });
  vl.refresh(50); const n = kap.ls.scroll.length; kap.fire('scroll'); // çizim beklerken kapanır
  vl.destroy(); items = [];
  assert.equal(kap.ls.scroll.length, n - 1); kap.fire('scroll'); await new Promise((r) => setTimeout(r, 30));
  assert.equal(kap.querySelectorAll('i').length, 0); vl.draw();
  const g = createContentGrid(h, { label: 'x', onActivate() {} }); g.set([{ key: 'a', name: 'a' }]); for (const v of ['small', 'list', 'large']) g.setView(v); assert.equal(g.el.ls.scroll.length, 1);
});

test('onay penceresinin üçüncü seçeneği: her düğme kendi yanıtını verir, Esc vazgeçer, alttaki pencere geri gelir', async () => {
  const { H, dlg, btn, esc } = pencere();
  H.openDlg((f) => f.append(h('p', {}, 'AYD penceresi')));
  for (const [yap, v] of [[() => btn('Değiştir').click(), true], [() => btn('İkisi de').click(), 'alt'], [() => btn('Vazgeç').click(), false], [esc, false]]) {
    const p = H.confirm('Başlık', 'metin', 'Değiştir', 'İkisi de'); yap(); assert.equal(await p, v); await settle();
    assert.ok(dlg.open && dlg.textContent.includes('AYD penceresi'));
  }
});
