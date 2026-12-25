// LENI penceresi: okunamayan sahne programı / sayı sessizce atılmaz (pro-aydinlatma 19).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { openLeniDialog, parseSchedule, store } from '../src/ext/lightenergy.js';

const el = (tag, attrs = {}, ...kids) => ({ tag, attrs, kids: kids.flat().filter((k) => k != null), value: attrs.value ?? '', append(...k) { this.kids.push(...k.flat()); }, replaceChildren(...k) { this.kids = k.flat(); } });
function find(n, pred, out = []) { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; }

test('LENI: yarım sahne programı kaydedilmez, eski program korunur ve okunamayan parça adıyla söylenir', () => {
  const doc = new CadDocument(), msgs = [], project = { ext: {}, list: [] };
  let dlg = null;
  const app = { message() {} };
  setHost({ app, editor: { doc, app }, doc, modelDoc: doc, h: el, toast: (m, bad) => msgs.push([m, !!bad]), fmt: String, project: () => project, saveProject() {}, unitMm: () => 1, openDlg: (b) => { dlg = el('form'); b(dlg, () => {}, () => {}); } });
  const S = store();
  S.zones.push({ id: 'z1', name: 'B', A: 50, Pn: 500, FA: 0.2, study: 's1', schedule: [{ scene: 'Tam ışık', h: 100 }] });
  openLeniDialog();
  const alan = (v) => find(dlg, (n) => n.tag === 'input' && String(n.attrs.value) === v)[0];
  const yaz = (inp, value) => { const target = { value }; inp.attrs.onchange({ target }); return String(target.value); };
  const prog = alan('Tam ışık=100');
  for (const kotu of ['Tam ışık=2000; Akşam=', 'Tam ışık=2000; Akşam', 'Tam ışık=2000; Akşam=abc', 'Tam ışık=2000; Akşam=-5', 'Tam ışık=2000; =500', 'Tam ışık=2000; Akşam=1=2']) {
    msgs.length = 0;
    assert.equal(yaz(prog, kotu), 'Tam ışık=100', kotu);
    assert.deepEqual(S.zones[0].schedule, [{ scene: 'Tam ışık', h: 100 }], kotu);
    assert.ok(msgs[0][1] && msgs[0][0].includes(kotu.split(';')[1].trim()), kotu);
  }
  yaz(prog, 'Tam ışık=2000; Akşam=500;');
  assert.deepEqual(S.zones[0].schedule, [{ scene: 'Tam ışık', h: 2000 }, { scene: 'Akşam', h: 500 }]);
  yaz(prog, ''); assert.deepEqual(S.zones[0].schedule, []);
  assert.deepEqual(parseSchedule('A=1; B='), [{ scene: 'A', h: 1 }]);
  // sayı olmayan metin alanı sessizce varsayılana döndürmez
  assert.equal(yaz(alan('0.2'), 'yüzde kırk'), '0.2'); assert.equal(S.zones[0].FA, 0.2);
  yaz(alan('0.2'), ''); assert.equal(S.zones[0].FA, undefined);
});
