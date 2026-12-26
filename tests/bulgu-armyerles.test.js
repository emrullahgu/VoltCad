// ARMYERLES, BAKIMFAKTORU, ACILBELGE: boş alan sessizce 0 sayılmaz, yapılmayan iş "yapıldı" denmez (pro-aydinlatma 12–15).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import * as LA from '../src/ext/lightauto.js';
import { openMfDialog } from '../src/ext/maint.js';
import { profileRows } from '../src/light/emerg-doc.js';
import { installDom, h as domH, El } from './_dom.js';

const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, style: {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat(); }, append(...k) { this.kids.push(...k.flat()); } });
const textOf = (n) => (n == null ? '' : typeof n !== 'object' ? String(n) : (n.kids || []).map(textOf).join('') + (n.textContent || ''));
function find(n, pred) { if (!n || typeof n !== 'object') return null; if (pred(n)) return n; for (const k of n.kids || []) { const r = find(k, pred); if (r) return r; } return null; }
const pl = (pts, closed, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', flag: closed ? 1 : 0, vertices: pts.map(([x, y]) => ({ x, y })), ...extra });

function kur() {
  const doc = new CadDocument(), msgs = [], project = { ext: {}, list: [] };
  const app = { inLayout: false, message: (m, bad) => msgs.push([m, !!bad]) };
  const ed = { doc, sel: new Set(), app, ucs: { a: 0 }, run(n) { return registry.actions[registry.commands[n] || n]?.(this, app); } };
  const H = { app, editor: ed, doc, modelDoc: doc, h: node, toast: (m, bad) => msgs.push([m, !!bad]), project: () => project, saveProject() {}, unitMm: () => 1, saveBlob() {}, renderLayers() {}, fmt: (v, d = 2) => (+v).toFixed(d), kapandi: false,
    openDlg: (b) => { const f = node('form'); H.kapandi = false; b(f, () => {}, () => { H.kapandi = true; }); H.dlg = f; return Promise.resolve(null); } };
  setHost(H);
  const [oda] = doc.addEntities('oda', [pl([[0, 0], [10000, 0], [10000, 8000], [0, 8000]], true)]);
  return { doc, ed, H, msgs, oda, bas: (l) => find(H.dlg, (n) => n.tag === 'button' && textOf(n) === l).attrs.onclick(),
    yaz: (etiket, v) => { let g = null; find(H.dlg, (n) => { const i = (n.kids || []).findIndex((x) => x?.tag === 'label' && textOf(x) === etiket); if (i >= 0) g = n.kids[i + 1]; return i >= 0; }); g.attrs.oninput({ target: { value: v } }); } };
}
const armatur = (doc) => [...doc.items.values()].filter((i) => i.e.type === 'INSERT').length;

test('ARMYERLES: boş U0, Ē, MF, H ya da çalışma düzlemi 0 sayılmaz; pencere açık kalır, çizim ve eski yerleşim değişmez', async () => {
  const k = kur();
  LA.cmdLayout(k.ed, [k.oda], { place: true });
  const n = armatur(k.doc); assert.ok(n > 0);
  k.ed.sel = new Set([k.oda]);
  await k.ed.run('ARMYERLES');
  for (const [etiket, v0] of [['En küçük U0', '0,6'], ['Hedef Ē [lx]', '500'], ['Bakım faktörü MF', '0,8'], ['Oda yüksekliği H [m] (ODA yoksa)', '3'], ['Çalışma düzlemi [m] (ODA yoksa)', '0,85'], ['Sarkma [m] (ODA yoksa)', '0']]) {
    k.yaz(etiket, '');
    for (const d of ['Hesapla', 'Yerleştir', 'Yerleştir']) { // ikinci basış da varsayılanla geçmemeli
      k.bas(d);
      const s = textOf(k.H.dlg);
      assert.doesNotMatch(s, /U0 .*≥/, `${etiket} ${d}`); assert.match(s, /Boş bırakılamaz/, `${etiket} ${d}`);
    }
    assert.equal(k.H.kapandi, false); assert.equal(armatur(k.doc), n); assert.equal(k.msgs.length, 0, etiket);
    k.yaz(etiket, v0);
  }
  k.yaz('En küçük U0', '0'); k.bas('Hesapla'); assert.match(textOf(k.H.dlg), /≥/, 'yazılan 0 geçerlidir');
  // hesaplanamayan oda: neden gösterilir, kapanmaz
  k.yaz('Hedef Ē [lx]', '0'); k.bas('Yerleştir');
  assert.equal(k.H.kapandi, false); assert.match(textOf(k.H.dlg), /Hedef Ē > 0/); assert.equal(armatur(k.doc), n);
  assert.ok(!k.msgs.some(([m]) => /0 armatür yerleştirildi/.test(m)));
  k.yaz('Hedef Ē [lx]', '500'); k.bas('Yerleştir'); assert.equal(k.H.kapandi, true);
});

test('ACILBELGE: boş ya da 0 armatür gücü / akü gerilimiyle 0 Ah yazılmaz, eksik girdi belgede söylenir', () => {
  const k = kur();
  const P = LA.docState(k.doc).params; Object.assign(P, { central: true, U: 24, lumW: 3 });
  const satir = () => { const d = LA.docData(k.doc); return { d, s: profileRows(d).filter((r) => r.group === 'Merkezi akü').map((r) => `${r.param} ${r.value}`).join('\n') }; };
  assert.match(satir().s, /boyutlandırılamadı.*acil armatür/, 'çizimde acil armatür yok');
  k.doc.addEntities('yol', [pl([[0, 0], [15000, 0]], false, { _acil: { k: 'route', w: 1.2, ad: 'K1' } })]);
  const n = LA.cmdEmergency(k.ed, { place: true }).placed;
  Object.assign(LA.docState(k.doc).params, { central: true, U: 24, lumW: 3 });
  // elle: C = n·3·1 h / (24 · η · DoD) · k
  const b = satir().d.battery; assert.ok(Math.abs(b.Ah - ((n * 3 * b.t_h) / (24 * b.eta * b.DoD)) * b.aging) < 1e-9);
  for (const [key, ad] of [['lumW', /acil güç/], ['U', /gerilim/]]) for (const v of ['', 0, -3]) {
    const p = LA.docState(k.doc).params, eski = p[key]; p[key] = v;
    const { d, s } = satir();
    assert.equal(d.battery, null, `${key} ${v}`); assert.match(s, /boyutlandırılamadı/); assert.match(s, ad); assert.doesNotMatch(s, /\bAh\b/);
    p[key] = eski;
  }
  LA.docState(k.doc).params.DoD = 80;
  assert.match(satir().s, /boyutlandırılamadı.*DoD/);
});

test('BAKIMFAKTORU: hesap hatalıyken "kaydedildi" denmez, pencere kapanmaz, eski kayıt korunur', async () => {
  installDom();
  const k = kur(), project = { ext: {}, list: [] };
  Object.assign(k.H, { h: domH, project: () => project });
  El.prototype.showModal = () => {}; El.prototype.close = () => {}; El.prototype.remove ||= function () {};
  const p = openMfDialog({ source: 'BAKIMFAKTORU', apply: false });
  const dlg = document.body.querySelector('dialog');
  const btn = [...dlg.querySelectorAll('button')].find((b) => b.textContent === 'Kaydet');
  const saat = [...dlg.querySelectorAll('input')].find((i) => i.getAttribute('max') === '8760'), eski = saat.value;
  saat.value = ''; saat.fire('input');
  assert.ok(btn.disabled, 'hatalıyken Kaydet kapalı');
  btn.fire('click');
  assert.equal(k.msgs.length, 0); assert.equal(project.ext.maint?.last ?? null, null);
  let bitti = false; p.then(() => { bitti = true; }); await new Promise((r) => setImmediate(r)); assert.equal(bitti, false);
  saat.value = eski; saat.fire('input'); assert.ok(!btn.disabled);
  btn.fire('click');
  assert.match(k.msgs[0][0], /MF = 0,\d+ kaydedildi/); assert.ok(project.ext.maint.last.MF > 0);
});
