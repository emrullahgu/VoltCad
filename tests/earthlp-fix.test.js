// earthlp inceleme düzeltmeleri — regresyon testleri:
//   1) PLI haberleşme satırı (IEC 62305-2:2010 Tablo B.9): 1 / 0,5 / 0,2 / 0,08 / 0,04 → PZ, RZ
//   2) YILDIRIMRISK / Hesap sekmesi açılınca KURGUSAL örnek projeye yazılmaz; işaretli örnek FV SPD / kurallarda yok sayılır
//   3) TOPRAKYONTEM açılıp kapanınca ext.earthing oluşmaz / yöntem değişmez
//   5) null bölge / hat öğeleri riskR1'i ve sonuç düğümlerini kırmaz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { riskR1, riskOutcome, sampleInput, pliOf, PLI_ROWS } from '../src/lightning/risk.js';
import { lpsFromProject } from '../src/pv/elecdesign.js';
import { earthLpFindings } from '../src/rules/earthlp.js';
import { registry, setHost } from '../src/ext-api.js';

const within = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

// --- sahte DOM (yalnız bu testlerin gereği kadar) ---
function el(tag, attrs = {}, ...kids) {
  const e = { tag, attrs: attrs || {}, children: [], value: attrs?.value ?? '', checked: !!attrs?.checked,
    append(...k) { this.children.push(...k.flat().filter((x) => x != null && x !== false)); },
    replaceChildren(...k) { this.children = k.flat().filter((x) => x != null && x !== false); },
    set textContent(t) { this.children = [String(t)]; }, get textContent() { return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); } };
  e.append(...kids);
  return e;
}
const walk = (n, fn) => { if (!n || typeof n !== 'object') return; fn(n); for (const c of n.children || []) walk(c, fn); };
const find = (root, pred) => { let r = null; walk(root, (n) => { if (!r && pred(n)) r = n; }); return r; };
const text = (n) => (n && typeof n === 'object' ? n.textContent : String(n ?? ''));

function fakeHost(proj) {
  const H = {
    project: () => proj, saveProject() {}, h: el, fmt: (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toFixed(d)),
    toast() {}, $: () => null, editor: { run() {} },
    lastForm: null,
    openDlg(cb) {
      return new Promise((resolve) => { const f = el('form'); H.lastForm = f; cb(f, resolve, () => {}); });
    },
  };
  return H;
}

test('1) PLI haberleşme satırı (Tablo B.9) ve PZ / RZ', () => {
  assert.deepEqual(PLI_ROWS.telecom, [1, 0.5, 0.2, 0.08, 0.04]);
  assert.deepEqual(PLI_ROWS.power, [1, 0.6, 0.3, 0.16, 0.1]);
  assert.equal(pliOf('telecom', 1), 1); assert.equal(pliOf('telecom', 1.5), 0.5); assert.equal(pliOf('telecom', 2.5), 0.2);
  assert.equal(pliOf('telecom', 4), 0.08); assert.equal(pliOf('telecom', 6), 0.04);
  // inceleme tekrarı: special + LO = icu, haberleşme hattı UW = 1,5 kV → PZ = PSPD·PLI·CLI = 1·0,5·1 = 0,5
  const inp = sampleInput(); inp.special = true; inp.zones[0].LO = 'icu';
  const r = riskR1(inp);
  assert.equal(r.ok, true);
  const tl = r.zones[0].perLine.find((x) => /Haberleşme/.test(x.name));
  within(tl.PZ, 0.5);
  // RZ = NI·PZ·LZ; NI = NG·AI·CI·CE·CT·10⁻⁶ = 4·4·10⁶·0,5·1·1·10⁻⁶ = 8; LZ = LO·(nz/nt)·(tz/8760) = 0,01 → RZ = 8·0,5·0,01 = 0,04
  within(tl.RZ, 0.04);
});

test('5) null bölge / hat öğeleri atlanır; riskR1 hata fırlatmaz', () => {
  const r = riskR1({ NG: 4, structure: { L: 10, W: 10, H: 5 }, nt: 1, zones: [{ nz: 1 }, null], lines: [null] });
  assert.equal(r.ok, true); assert.equal(r.lines.length, 0); assert.equal(r.zones.length, 1);
  const r2 = riskR1({ NG: 4, structure: null, nt: 1, zones: [null], lines: null, measures: null });
  assert.equal(r2.ok, false); assert.ok(r2.errors.length >= 1);
  assert.equal(riskR1(null).ok, false);
  const r3 = riskR1({ NG: 4, structure: { L: 10, W: 10, H: 5 }, nt: 1, zones: [{ nz: 1 }], lines: [{ type: 'power', adj: 'bozuk' }] });
  assert.equal(r3.ok, true); assert.equal(r3.lines[0].NDJ, 0);
});

test('2) işaretli kurgusal örnek: riskOutcome, FV SPD ve kural paketi yok sayar', () => {
  const s = sampleInput();
  assert.equal(s.sample, true);
  assert.equal(riskOutcome({ input: s }), null);
  const P = { ext: { lightning: { cls: 'III', risk: { input: s } } } };
  assert.equal(lpsFromProject(P, {}).lps, null);
  assert.equal(lpsFromProject({ ext: { lightning: { cls: 'III' } } }, {}).lps, null);
  assert.ok(!earthLpFindings(P).some((x) => /^LPR\./.test(x.code)));
  // kullanıcı verisi (işaretsiz) hâlâ sonuç üretir
  const u = sampleInput(); delete u.sample;
  assert.equal(riskOutcome({ input: u }).required, true);
  assert.ok(earthLpFindings({ ext: { lightning: { risk: { input: u } } } }).some((x) => x.code === 'LPR.RISK'));
});

test('2, 3, 5) arayüz: pencereleri açmak projeyi değiştirmez; ilk düzenleme kaydeder', async () => {
  const proj = { list: [], ext: { lightning: { cls: 'III' }, earthgrid: { rho: 100 } } };
  const H = fakeHost(proj);
  setHost(H);
  const ext = await import('../src/ext/earthlp.js');

  // --- YILDIRIMRISK: açılış örneği projeye yazmaz ---
  const before = JSON.stringify(proj.ext);
  registry.actions.lprisk();
  assert.ok(H.lastForm);
  assert.equal(JSON.stringify(proj.ext), before, 'pencereyi açmak ext.lightning.risk yazmamalı');
  assert.equal(proj.ext.lightning.risk, undefined);
  assert.equal(lpsFromProject(proj, {}).lps, null);
  assert.ok(find(H.lastForm, (n) => n.attrs?.['data-lr'] === 'sample'), 'kurgusal örnek uyarısı gösterilir');
  assert.ok(!find(H.lastForm, (n) => n.attrs?.['data-lr'] === 'apply'), 'örnekte "sınıfı uygula" düğmesi yok');
  // Hesap sekmesi de yazmaz
  const calc = registry.calcs.find((x) => x.key === 'lprisk');
  calc.render();
  assert.equal(proj.ext.lightning.risk, undefined);

  // ilk düzenleme: NG alanı → projeye bağlanır, örnek işareti kalkar
  const ng = find(H.lastForm, (n) => n.tag === 'input' && n.attrs?.['data-lr'] === 'NG');
  ng.attrs.oninput({ target: { value: '5' } });
  assert.ok(proj.ext.lightning.risk?.input, 'düzenleme projeye kaydedilir');
  assert.equal(proj.ext.lightning.risk.input.sample, undefined);
  assert.equal(proj.ext.lightning.risk.input.NG, 5);
  assert.equal(proj.ext.lightning.cls, 'III', 'mevcut YK ayarı korunur');
  assert.equal(riskOutcome(proj.ext.lightning.risk).required, true);

  // --- bozuk .vcad: null hat / bölge → arayüz kırılmaz ---
  proj.ext.lightning.risk = { input: { NG: 4, structure: { L: 10, W: 10, H: 5 }, nt: 1, zones: [{ nz: 1 }, null], lines: [null] }, report: false };
  registry.actions.lprisk();
  const res = find(H.lastForm, (n) => n.attrs?.['data-lr'] === 'result');
  assert.ok(res && res.children.length > 0);
  const nodes = ext._test.riskResultNodes({ input: { NG: 4, structure: { L: 10, W: 10, H: 5 }, nt: 1, zones: [{ nz: 1 }], lines: [null] } });
  assert.ok(text(nodes[0]).length > 0);

  // --- TOPRAKYONTEM: aç / kapat → ext.earthing oluşmaz ---
  assert.equal(proj.ext.earthing, undefined);
  registry.actions.earthmethod();
  assert.equal(proj.ext.earthing, undefined, 'pencereyi açmak ext.earthing oluşturmamalı');
  const sel = find(H.lastForm, (n) => n.tag === 'select' && n.attrs?.['data-em'] === 'method');
  const opt0 = sel.children[0];
  assert.equal(opt0.attrs.value, ''); assert.equal(opt0.attrs.selected, true, '"seçilmedi" seçili görünür');
  // "seçilmedi" (method null) olan proje: açılınca yöntem değişmez
  proj.ext.earthing = { method: null, profiles: {} };
  registry.actions.earthmethod();
  assert.equal(proj.ext.earthing.method, null);
  // kullanıcı seçimi yazılır
  const sel2 = find(H.lastForm, (n) => n.tag === 'select' && n.attrs?.['data-em'] === 'method');
  sel2.attrs.onchange({ target: { value: 'en50522' } });
  assert.equal(proj.ext.earthing.method, 'en50522');
  sel2.attrs.onchange({ target: { value: '' } });
  assert.equal(proj.ext.earthing.method, null);
  // earthState salt okunur
  delete proj.ext.earthing;
  assert.equal(ext.earthState(), null);
  assert.equal(proj.ext.earthing, undefined);
  assert.equal(ext.earthState(true).method, null);
  setHost(null);
});
