// VERITABLO ızgarası: hücre düzenleyicisi açıkken odak, sıralama, süzgeç ve kesme doğru hücrede kalır
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, El } from './_dom.js';
import { GridModel, createGrid } from '../src/ui/grid.js';

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
Object.assign(El.prototype, { setSelectionRange() {} });
function kur() {
  installDom();
  const dlg = new El('dialog'); document.body.append(dlg);
  const other = new El('input'); dlg.append(other);
  const m = new GridModel({ columns: [{ key: 'ad', label: 'Ad', type: 'text' }, { key: 'p', label: 'Güç', type: 'num' }], rows: [['a', 3], ['b', 1], ['c', 2]].map(([ad, p]) => ({ key: ad, ad, p })) });
  const g = createGrid(dlg, m), q = (s) => g.el.querySelector(s);
  return { dlg, other, m, g, kb: q('.vg-kb'), edit: () => q('.vg-edit'), frow: q('.vg-frow'), filter: (k) => g.el.querySelectorAll('.vg-f input').find((x) => x.dataset.k === k), status: () => q('.vg-status').innerHTML,
    sort: (c) => { const t = new El('div'); t.dataset.c = String(c); q('.vg-head').fire('click', { target: t }); }, val: (key, col) => m.rowValue(m.rows.find((r) => r.key === key), m.columns.find((c) => c.key === col)) };
}
const cut = (kb) => { const got = []; kb.fire('cut', { clipboardData: { setData: (_, v) => got.push(v) } }); return got; };

test('hücre düzenlenirken başka kutuya geçilince değer işlenir, odak o kutuda kalır', async () => {
  const { m, g, other, kb, edit, val, dlg } = kur();
  m.select(0, 0); g.focus(); g.openEditor(); edit().value = 'yeni';
  other.focus(); await tick();
  assert.equal(val('a', 'ad'), 'yeni'); assert.ok(!edit()); assert.ok(document.activeElement === other, 'odak ızgaraya geri alınmaz');
  g.focus(); g.openEditor(); edit().blur(); await tick(); // boş yere tık: odak hiçbir alanda değil
  assert.ok(document.activeElement === kb);
  g.openEditor(); const e = edit(); e.fire('blur'); await tick(); assert.ok(document.activeElement === kb, 'pencere odağı gidince de ızgarada kalır'); void dlg;
});

test('geçersiz değer açıkken sıralama yapılmaz; düzeltilen değer kendi satırına yazılır', async () => {
  const { m, g, other, edit, sort, val } = kur();
  m.select(0, 1); g.focus(); g.openEditor(); edit().value = 'abc'; other.focus(); await tick();
  assert.ok(edit()); sort(1); assert.equal(m.keyAt(0), 'a');
  m.setSort([{ key: 'p', dir: 'asc' }]); g.drawNow(); // görünüm başka yoldan değişse de
  assert.equal(edit().style.top, `${m.viewIndexOfKey('a') * 22}px`);
  edit().value = '9'; edit().fire('keydown', { key: 'Enter' });
  assert.deepEqual(['a', 'b', 'c'].map((k) => val(k, 'p')), [9, 1, 2]); assert.ok(!edit());
  sort(1); assert.deepEqual([m.keyAt(0), m.keyAt(2)], ['a', 'b'], 'yeniden sıralanabilir');
});

test('geçersiz değer açıkken süzgeç bekler, düzenleme bitince uygulanır; görünmeyen satır da kendi değerini alır', async () => {
  const { m, g, edit, filter, val } = kur();
  m.select(0, 1); g.focus(); g.openEditor(); edit().value = 'abc';
  const f = filter('ad'); f.focus(); await tick(); f.value = 'b'; f.fire('input'); await tick(200);
  assert.equal(m.rowCount, 3); assert.ok(edit());
  edit().value = '7'; edit().fire('keydown', { key: 'Enter' });
  assert.equal(val('a', 'p'), 7); assert.equal(m.rowCount, 1);
  f.value = ''; f.fire('input'); await tick(200); m.select(0, 1); g.openEditor(); edit().value = '8'; m.setQuickFilter('c'); edit().fire('keydown', { key: 'Enter' });
  assert.deepEqual(['a', 'b', 'c'].map((k) => val(k, 'p')), [8, 1, 2]);
});

test('birden çok aralık kesilmez: panoya alınmayan hücre boşalmaz', () => {
  const { m, kb, val, status } = kur();
  m.select(0, 0); m.select(2, 0, { add: true });
  assert.deepEqual(cut(kb), []); assert.deepEqual([val('a', 'ad'), val('c', 'ad')], ['a', 'c']); assert.match(status(), /tek aralık/);
  m.select(2, 0); assert.deepEqual(cut(kb).map((x) => x.trim()), ['c']); assert.equal(val('c', 'ad'), '');
});

test('seçenekli hücrede yazılan harf seçeneği seçer: K + Enter eski değerde kalmaz, art arda yazılan "16" 16 olur', () => {
  installDom();
  const dlg = new El('dialog'); document.body.append(dlg);
  const m = new GridModel({ columns: [{ key: 'egri', label: 'Eğri', type: 'enum', options: ['B', 'C', 'D', 'K', 'Z'] }, { key: 'In', label: 'In', type: 'enum', nullable: true, options: [6, 10, 16, 100].map((v) => ({ value: v, label: `${v} A` })) }, { key: 'tur', label: 'Tür', type: 'enum', options: [{ value: 'x', label: 'Diğer' }, { value: 'isi', label: 'Isıtma' }, { value: 'mil', label: 'İletken' }] }],
    rows: [{ key: 'a', egri: 'B', In: 6, tur: 'x' }] });
  const g = createGrid(dlg, m), kb = g.el.querySelector('.vg-kb'), edit = () => g.el.querySelector('.vg-edit');
  const yaz = (c, s) => {
    m.select(0, c); g.focus(); kb.fire('keydown', { key: s[0] });
    let durdu = 0; for (const k of s.slice(1)) edit().fire('keydown', { key: k, preventDefault: () => { durdu++; } });
    assert.equal(durdu, s.length - 1, 'tarayıcının kendi araması karışmaz');
    edit().fire('keydown', { key: 'Enter' }); return m.rowValue(m.rows[0], m.columns[c]);
  };
  assert.equal(yaz(0, 'K'), 'K'); assert.equal(yaz(0, 'z'), 'Z');
  assert.equal(yaz(1, '16'), 16); assert.equal(yaz(1, '100'), 100);
  assert.equal(yaz(2, 'i'), 'mil'); assert.equal(yaz(2, 'ı'), 'isi');
  m.select(0, 0); g.openEditor(); edit().value = 'Z'; edit().fire('keydown', { key: 'q' }); assert.match(g.el.querySelector('.vg-status').innerHTML, /geçerli değil/); edit().fire('keydown', { key: 'Enter' }); assert.equal(m.rowValue(m.rows[0], m.columns[0]), 'Z', 'eşleşmeyen harf değeri değiştirmez');
});
