// rc.5 pano kusurları: ana şalter önerisi, varsayılan açma eğrisi, faz dengeleme, kısaltmalar, sistem kuralları, yön yalıtımı, odak
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { newPanel, computePanel, balancePhases, mainDevice, panelEntities, RATINGS, MAIN_CURVE } from '../src/panel.js';
import { panelLevelIssues, loopRules, loopMissText } from '../src/rules/panel-level.js';
import { CadDocument } from '../src/document.js';
import { lowerFirst, t } from '../src/i18n.js';
import { isolateText } from '../src/ui/bidi.js';
import { keepFocus } from '../src/ui/keepfocus.js';
import { installDom, h, El } from './_dom.js';
import { setHost } from '../src/ext-api.js';
import { initPanelUI, panelDialog } from '../src/ui/panel-ui.js';

const nf = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : String(+(+v).toFixed(d)));
const C = (o) => ({ desc: 'yük', kind: 'priz', phase: 'L1', P: 1, cos: 1, L: 10, cable: 'NYM 3x2,5', S: 2.5, In: 0, curve: 'B', ...o });
const pano = (circuits, o = {}) => ({ ...newPanel(), ks: 0.7, ...o, circuits });
const codes = (pn, r) => panelLevelIssues(pn, r, nf, (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), () => '').map((q) => q.code);

test('ana şalter önerisi fazdaki en büyük tek devre akımından küçük olamaz (ks tek devreyi azaltmaz)', () => {
  // elle: 2,1 kW / (230 V · 0,9) = 10,14 A; 0,7 · 10,14 = 7,1 A → eski öneri 10 A < 10,14 A
  const pn = pano([C({ no: 1, P: 2.1, cos: 0.9 })]), r = computePanel(pn);
  assert.ok(Math.abs(r.IbMax.I - 2100 / (230 * 0.9)) < 0.01);
  assert.ok(Math.abs(r.Imax - 0.7 * r.IbMax.I) < 0.01);
  assert.equal(r.mainAuto, RATINGS.find((x) => x >= r.IbMax.I)); assert.ok(r.main > r.IbMax.I); assert.equal(r.warnMain, false);
});
test('besleme kablosu denetimi önerilen ana şalteri izler', () => {
  // ks 0,2: talep 4,4 A, tek devre 21,7 A → ana şalter 25 A; 2,5 mm² besleme 25 A'e göre yargılanır (Ib'ye göre değil)
  const pn = pano([C({ no: 1, P: 5, S: 4 })], { ks: 0.2 }); pn.feeder = { ...pn.feeder, cable: 'NYM 5x1,5', S: 1.5, L: 10 };
  const r = computePanel(pn);
  assert.equal(r.main, 25); assert.ok(r.feedAmp.IzC < 25); assert.equal(r.feedAmp.okIz, false);
});
test('elle girilen küçük ana şalter: devre akımına ve en büyük çıkışa göre ayrı uyarı', () => {
  const pn = pano([C({ no: 1, P: 2.1, cos: 0.9, In: 16 })], { mainIn: 10 }), r = computePanel(pn);
  assert.equal(r.warnMain, true); assert.equal(r.warnMainBy, 'circuit'); assert.deepEqual(r.warnMainCb, { In: 16, no: '1' });
  assert.deepEqual(codes(pn, r).filter((c) => /MAIN/.test(c)), ['PNL.MAIN', 'PNL.MAINCB']);
  const ok = computePanel({ ...pn, mainIn: 25 }); assert.equal(ok.warnMain, false); assert.equal(ok.warnMainCb, null);
});
test('gerilim girilmemiş: talep akımı ve ana şalter bilinmiyor (sonsuz ya da 0 değil)', () => {
  const pn = pano([C({ no: 1 })], { U: '' }), r = computePanel(pn);
  assert.equal(r.It, null); assert.equal(r.main, null); assert.equal(r.warnMain, false); assert.ok(codes(pn, r).includes('PNL.LOADUNK')); assert.ok(!codes(pn, r).includes('PNL.NOMAIN'));
});
test('açma eğrisi seçilmemişse pencere, hesap ve rapor C kullanır', async () => {
  const pn = pano([C({ no: 1 })]); delete pn.mainCurve; delete pn.feeder.curve;
  assert.equal(MAIN_CURVE, 'C'); assert.equal(mainDevice(pn, 25).curve, 'C');
  const root = openPano(pn); await new Promise((r2) => setImmediate(r2));
  const cur = root.querySelectorAll('select').filter((s) => { const o = s.querySelectorAll('option').map((x) => x.textContent); return o.join() === 'B,C,D'; });
  const sel = (s) => s.querySelectorAll('option').find((o) => o.selected)?.textContent;
  assert.deepEqual(cur.map(sel), ['C', 'C', 'B']); // ana şalter, besleme, devre
});
test('faz dengeleme: iyileşme yoksa hiçbir devre değişmez', () => {
  const a = pano([C({ no: 1, P: 3, phase: 'L2' }), C({ no: 2, P: 2, phase: 'L3' }), C({ no: 3, P: 1, phase: 'L1' })]);
  balancePhases(a); assert.deepEqual(a.circuits.map((c) => c.phase), ['L2', 'L3', 'L1']);
  const b = pano([C({ no: 1, P: 3 }), C({ no: 2, P: 2 }), C({ no: 3, P: 1 })]);
  balancePhases(b); assert.equal(new Set(b.circuits.map((c) => c.phase)).size, 3);
});
test('çizilen cetvelde Iz′ yukarı yuvarlanmaz', () => {
  const pn = pano([C({ no: 1, P: 1, S: 2.5, group: 1 })], { ambient: 35 }), r = computePanel(pn);
  const iz = r.rows[0].IzC; assert.ok(iz % 1 > 0.05, String(iz));
  const txt = JSON.stringify(panelEntities(new CadDocument(), pn, [0, 0], 2.5).entities);
  assert.ok(txt.includes((+iz.toFixed(1)).toLocaleString('tr-TR')), txt.slice(0, 400));
});
test('kısaltmalar küçültülmez', () => {
  assert.equal(lowerFirst('LED panel', 'tr'), 'LED panel'); assert.equal(lowerFirst('Etanj priz (IP44)', 'tr'), 'etanj priz (IP44)');
  assert.equal(lowerFirst('AG sayacı', 'tr'), 'AG sayacı'); assert.equal(lowerFirst('Steckdose', 'de'), 'Steckdose'); assert.equal(lowerFirst('İç priz', 'tr'), 'iç priz');
});
test('otomatik kesme metni kullanılan sistemin kuralını yazar', () => {
  const id = (s) => s;
  assert.match(loopRules(['TT'], id), /RA·IΔn/); assert.doesNotMatch(loopRules(['TT'], id), /^TN|411\.4\.4|411\.6\.4/);
  assert.match(loopRules(['TN-S'], id), /411\.4\.4/); assert.doesNotMatch(loopRules(['TN-S'], id), /RA·IΔn/); assert.match(loopRules(['IT'], id), /411\.6\.4/);
  assert.match(loopMissText('RA', id), /BOYUTLANDIR/);
});
test('Arapça metinde sayı ve bağıntılar yalıtılır; Türkçe metin değişmez', () => {
  assert.equal(isolateText('Ze = 0,35 Ω'), 'Ze = 0,35 Ω');
  assert.equal(isolateText('تيار الطلب 12,5 A'), 'تيار الطلب \u206612,5 A\u2069');
  const s = isolateText('الطلب 3 kW   cos φ 0,9 (Ib ≤ In) نعم'); assert.equal(s.replace(/[\u2066\u2069]/g, ''), 'الطلب 3 kW   cos φ 0,9 (Ib ≤ In) نعم');
  assert.equal((s.match(/\u2066/g) || []).length, (s.match(/\u2069/g) || []).length);
});
test('AGMODELI: yeniden çizimde odak aynı sıradaki alanda kalır, Tab ile sonrakine geçer', () => {
  installDom(); const box = new El('div'); document.body.append(box); const keep = keepFocus(box);
  const draw = () => box.replaceChildren(h('input', { type: 'number' }), h('input', { type: 'number' }), h('select', {}));
  draw(); const at = () => box.querySelectorAll('input,select').indexOf(document.activeElement);
  box.querySelectorAll('input')[1].focus(); keep(draw); assert.equal(at(), 1);
  const i = box.querySelectorAll('input')[1]; i.fire('keydown', { key: 'Tab' }); keep(draw); assert.equal(at(), 2);
});
test('pano kuralı metinleri 12 dilde çevrili (t parametre olduğundan çıkarıcı görmez)', () => {
  const src = readFileSync(new URL('../src/rules/panel-level.js', import.meta.url), 'utf8');
  const keys = [...src.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\'/g, "'")); assert.ok(keys.length > 15);
  const root = new URL('../src/locales/', import.meta.url), miss = [];
  for (const l of ['en', 'de', 'fr', 'es', 'it', 'pt-BR', 'pl', 'ru', 'ar', 'ja', 'zh-CN', 'ko']) {
    const d = {}; for (const f of readdirSync(new URL(l + '/', root))) if (f.endsWith('.json')) Object.assign(d, JSON.parse(readFileSync(new URL(`${l}/${f}`, root), 'utf8')));
    for (const k of [...keys, 'açma\u0004Eğri']) if (!d[k]) miss.push(`${l}: ${k}`);
  }
  assert.deepEqual(miss, []); assert.equal(t('x'), 'x');
});

function openPano(pn) {
  installDom(); Object.defineProperty(El.prototype, 'options', { configurable: true, get() { return this.querySelectorAll('option'); } }); let form; const project = { list: [pn], cur: 0, source: null };
  const dlg = new El('div'); dlg.id = 'dlg'; document.body.append(dlg);
  setHost({ h, $: (q) => document.querySelector(q), fmt: String, toast() {}, openDlg: (fn) => new Promise((r) => { form = new El('form'); dlg.append(form); fn(form, r, () => {}); }) });
  initPanelUI({ project, get current() { return pn; }, set current(_) { /* tek pano */ }, save() {}, projectResult: () => computePanel(pn), descendants: () => new Set() });
  panelDialog(); return form;
}
