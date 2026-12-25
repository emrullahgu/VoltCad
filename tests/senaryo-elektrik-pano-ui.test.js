// Pano penceresi (sahte DOM): kablo adı ↔ kesit eşitleme, yeni devre, faz değişimi, pano adı uyarısı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h, El } from './_dom.js';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import { initPanelUI, panelDialog } from '../src/ui/panel-ui.js';

test('pano penceresi: kablo alanları hesapla eşit kalır, yeni devre tekil numara ve boş faz alır', async () => {
  installDom();
  Object.defineProperty(El.prototype, 'options', { configurable: true, get() { return this.querySelectorAll('option'); } });
  const f = new El('form'), dlg = new El('div'), msgs = [];
  document.body.append(dlg); dlg.append(f);
  const host = { h, $: () => dlg, fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), toast: (m) => msgs.push(m), openDlg: (fn) => new Promise((res) => fn(f, res, () => {})), modelDoc: new CadDocument(), editor: {}, app: {} };
  setHost(host);
  const pn = { ...newPanel(), name: 'P1' };
  pn.circuits = [{ no: '1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 0, rcd: true }, { no: '3', desc: 'Motor', kind: 'motor', phase: '3F', P: 90, cos: 0.85, L: 20, cable: 'NYY 4x300', S: 300, curve: 'D', In: 250 }];
  const project = { list: [pn], cur: 0, source: null };
  const { computeProject } = await import('../src/panel.js');
  initPanelUI({ project, current: pn, save() {}, setProject() {}, projectResult: (p) => computeProject(project.list).get(p.name), descendants: () => new Set([pn.name]), confirm: async () => true, saveBlob() {}, renderLayers() {}, pickRoute() {}, newDrawing() {} });
  panelDialog();
  const inputs = () => f.querySelectorAll('input'), byVal = (v) => inputs().find((i) => i.value === v);
  // listede olmayan kesit ve anma akımı gizlenmez
  const opts = f.querySelectorAll('option').filter((o) => o.selected).map((o) => o.value);
  assert.ok(opts.includes('300') && opts.includes('250'));
  // devre kablo adı → kesit
  const c = byVal('NYM 3x2,5'); c.value = 'N2XH 3x6'; c.fire('input'); c.fire('change');
  assert.equal(pn.circuits[0].S, 6);
  // besleme kablosu adı → S, S_PE, n, malzeme; kesit → ad
  const fc = byVal(pn.feeder.cable); fc.value = '2x(4x95)'; fc.fire('input'); fc.fire('change');
  assert.deepEqual([pn.feeder.S, pn.feeder.n, pn.feeder.mat], [95, 2, 'Cu']);
  const fs = byVal('95'); assert.ok(fs, 'S alanı yenilendi'); fs.value = '120'; fs.fire('change');
  assert.equal(pn.feeder.S, 120); assert.match(pn.feeder.cable, /4x120/); assert.equal(pn.feeder.n, 2);
  // yeni devre: tekil no, en az yüklü faz
  f.querySelectorAll('button').find((b) => b.textContent.includes('Devre') && b.textContent.startsWith('+')).fire('click');
  const yeni = pn.circuits.at(-1); assert.equal(yeni.no, '2'); assert.notEqual(yeni.phase, 'L1');
  // faz değişince damar sayısı
  const ph = f.querySelectorAll('select').find((s) => s.querySelectorAll('option').some((o) => o.value === '3F'));
  ph.value = '3F'; ph.fire('change');
  assert.equal(pn.circuits[0].cable, 'N2XH 5x6');
  // gücü eksik okunan devre: P'ye aynı değer yeniden yazılınca kullanıcı onaylamış olur; başka alan işareti kaldırmaz
  const eksik = (r) => computeProject([pn]).get('P1').rows.find((x) => x.no === r.no).missing.includes('guc'), d1 = pn.circuits[0];
  Object.assign(d1, { P: 2.75, _gucEksik: 2.75, cos: 0.93 });
  f.querySelectorAll('button').find((b) => b.textContent.includes('Devre') && b.textContent.startsWith('+')).fire('click'); // satırlar yenilenir
  const co = byVal('0.93'); co.value = '0.9'; co.fire('input'); assert.equal(eksik(d1), true);
  const p1 = byVal('2.75'); p1.fire('input'); assert.deepEqual([d1.P, eksik(d1)], [2.75, false]);
});
