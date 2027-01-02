// DC sistem eklentisi (src/ext/dcsys.js): sahte ana makineyle DCKISADEVRE / AKUBOYUT pencereleri, proje verisinde kalıcılık,
// katalog bağlantısı (projeye gömme), CSV, LISP işlevleri ve elektrik raporu bölümü ("Yöntem: Doan" etiketi)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { examplePanel } from '../src/panel.js';
import { memoryLibrary } from '../src/catalog.js';
import { S as CAT, loadGeneric, initLibrary } from '../src/ext/catalog.js';
import { dcState, dcRead, computeSc, computeBattery, reportSection, exportScCsv, dcRecords, KEY } from '../src/ext/dcsys.js';

const GEN = Object.fromEntries(fs.readdirSync('data/catalog/generic').map((f) => [f, JSON.parse(fs.readFileSync(`data/catalog/generic/${f}`, 'utf8'))]));
const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
function findAll(n, pred, out = []) {
  if (!n || typeof n !== 'object') return out;
  if (pred(n)) out.push(n);
  for (const k of n.kids || n.items || []) findAll(k, pred, out);
  return out;
}
const find = (n, pred) => findAll(n, pred)[0] || null;
const textOf = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : (n.kids || n.items || []).map(textOf).join(''));

async function setup() {
  const doc = new CadDocument();
  const project = { list: [examplePanel()], cur: 0, source: { SkQ: '', Sr: '', uk: '', Pk: '', Ur: 400, c: 1.1 } };
  const toasts = [], saved = [];
  let saves = 0;
  const ed = { doc, sel: new Set(), app: { message() {} }, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, {}); } };
  const H = {
    app: ed.app, editor: ed, renderer: { request() {} }, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, $: () => null,
    toast: (m, bad) => toasts.push([m, !!bad]), fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), saveBlob: async (...a) => { saved.push(a); },
    project: () => project, saveProject: () => { saves++; }, dlgs: [],
    openDlg: (build) => new Promise((resolve) => {
      const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } };
      build(f, resolve, () => {});
      H.dlgs.push(f);
      H.lastDlg = f;
      resolve(null);
    }),
  };
  setHost(H);
  await initLibrary(memoryLibrary());
  CAT.store.clear('generic');
  await loadGeneric(GEN);
  return { H, project, toasts, saved, saves: () => saves };
}

test('komutlar kayıtlı; DCKISADEVRE penceresi örnek sonucu gösterir, proje verisini ilk değişiklik oluşturur', async () => {
  const { H, project } = await setup();
  for (const c of ['DCKISADEVRE', 'DCKD', 'DCSC', 'AKUBOYUT', 'AKÜBOYUT', 'BATTSIZE', 'DCKISADEVRECSV']) assert.ok(registry.commands[c], c);
  assert.equal(project.ext?.[KEY], undefined, 'pencere açılmadan proje verisi oluşmaz');
  H.editor.run('DCKISADEVRE');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(project.ext?.[KEY], undefined, 'pencereyi açmak örnek hesabı kaydetmez');
  const dlg = H.lastDlg;
  const total = find({ items: dlg.items }, (n) => n.attrs?.['data-dc'] === 'total');
  assert.match(textOf(total), /ip = .* kA, tp = .* ms, Ik = /);
  const arc = find({ items: dlg.items }, (n) => n.attrs?.['data-dc'] === 'arc');
  assert.match(textOf(arc), /J\/cm²/);
  const cv = find({ items: dlg.items }, (n) => n.attrs?.['data-dc'] === 'curve');
  assert.match(cv.attrs.html, /^<svg [^>]*><path d="M30.0,105.0 L/);
  // kaynak ekle → yeniden çizim, durum güncel
  const addBtn = find({ items: dlg.items }, (n) => n.tag === 'button' && n.attrs?.['data-add'] === 'custom');
  addBtn.attrs.onclick();
  const st = project.ext[KEY];
  assert.ok(st && !st.usedSc && !st.usedBatt && !st.report, 'rapora kendiliğinden eklenmez');
  assert.equal(st.sc.sources.length, 3);
  // girdi değişikliği → hesap güncellenir
  const ik1 = computeSc().sc.total.Ik;
  const rbl = find({ items: dlg.items }, (n) => n.tag === 'input' && n.attrs?.['data-k'] === 'RBL_ohm');
  rbl.attrs.onchange({ target: { value: '0.05' } });
  assert.equal(st.sc.sources[0].RBL_ohm, 0.05);
  assert.ok(computeSc().sc.total.Ik < ik1);
  // kaynak sil
  const del = findAll({ items: dlg.items }, (n) => n.tag === 'button' && n.attrs?.['data-act'] === 'del');
  del[del.length - 1].attrs.onclick();
  assert.equal(st.sc.sources.length, 2);
});

test('katalog kaydı seçimi: projeye gömülür, akü direnci kayıttan tamamlanır', async () => {
  const { H, project } = await setup();
  const recs = dcRecords('BATTERY');
  assert.ok(recs.length >= 2);
  assert.equal(dcRecords('RECTIFIER').length, 1);
  const st = dcState();
  H.editor.run('DCKISADEVRE');
  const sel = find({ items: H.lastDlg.items }, (n) => n.tag === 'select' && n.attrs?.['data-k'] === 'catalogId');
  sel.attrs.onchange({ target: { value: 'gen-dc-aku-vrla-2v-200ah-ornek' } });
  assert.equal(st.sc.sources[0].catalogId, 'gen-dc-aku-vrla-2v-200ah-ornek');
  assert.ok(CAT.store.layers.project.has('gen-dc-aku-vrla-2v-200ah-ornek'), 'kayıt projeye gömüldü');
  const R = computeSc();
  const p = R.sources.find((s) => s.kind === 'battery');
  assert.ok(Math.abs(p.RB_ohm - (st.sc.sources[0].cells * 0.6 + st.sc.sources[0].Rconn_mOhm) / 1000) < 1e-12);
});

test('AKUBOYUT: görev çevrimi düzenleme, KGK ve havalandırma; rapor bölümü ve LISP', async () => {
  const { H, project, saved } = await setup();
  H.editor.run('AKUBOYUT');
  assert.equal(project.ext?.[KEY], undefined);
  const dlg = H.lastDlg;
  assert.match(textOf(find({ items: dlg.items }, (n) => n.attrs?.['data-dc'] === 'batt' && n.tag === 'div' && /Ah/.test(textOf(n)) && /C = F/.test(textOf(n)))), /C = F · Tt · DM · AF/);
  assert.match(textOf(find({ items: dlg.items }, (n) => n.attrs?.['data-dc'] === 'vent')), /m³\/h/);
  const n0 = dcRead().batt.periods.length;
  find({ items: dlg.items }, (n) => n.attrs?.['data-act'] === 'addp').attrs.onclick();
  const st = project.ext[KEY];
  assert.equal(st.batt.periods.length, n0 + 1);
  find({ items: dlg.items }, (n) => n.attrs?.['data-act'] === 'delp').attrs.onclick();
  assert.equal(st.batt.periods.length, n0);
  // boşalma tablosu metinden
  const ta = find({ items: dlg.items }, (n) => n.tag === 'textarea');
  ta.attrs.onchange({ target: { value: '1;250\n59;51\n60;50\n119;30,2\n120;30' } });
  assert.deepEqual(st.batt.table, [[1, 250], [59, 51], [60, 50], [119, 30.2], [120, 30]]);
  assert.equal(computeBattery().batt.userTable, true);
  // KGK aç
  st.ups.on = true;
  const B = computeBattery();
  assert.ok(B.ups.autonomy.ok);
  // rapor: her iki bölüm (kısa devre penceresi de kullanılmış say), Doan etiketi
  assert.equal(st.usedSc, false); assert.equal(st.usedBatt, false);
  st.usedSc = true; st.usedBatt = true;
  const out = [];
  const D = { heading: (t) => out.push(['h', t]), para: (t) => out.push(['p', t]), kv: (rows) => out.push(['kv', rows.map((r) => r.join(': ')).join(' | ')]), table: (c, rows) => out.push(['t', rows.map((r) => r.join(' ')).join(' | ')]) };
  reportSection(D, st);
  const txt = out.map((x) => x[1]).join('\n');
  assert.match(txt, /DC kısa devre akımları — IEC 61660-1/);
  assert.match(txt, /Akü boyutlandırma — IEEE Std 485/);
  assert.match(txt, /Yöntem: Doan/);
  assert.match(txt, /IEC 62485-2/);
  // registry üzerinden rapor bölümü (report = false → yazmaz)
  const fn = registry.reportSections[registry.reportSections.length - 1];
  const out2 = [];
  st.report = false;
  fn({ ...D, heading: (t) => out2.push(t), para: (t) => out2.push(t) });
  assert.equal(out2.length, 0);
  st.report = true;
  // LISP
  const defs = {};
  for (const inst of registry.lispInstallers) inst({ def: (n, f) => { defs[n] = f; } });
  assert.equal(defs['VC:DCSC-IP'](), null, 'kısa devre verisi girilmedi: örneğin sonucu verilmez'); assert.equal(await exportScCsv(), null);
  st.sc.Tk_s = 0.9; // veri girildi
  assert.ok(defs['VC:DCSC-IP']() > defs['VC:DCSC-IK']());
  assert.ok(defs['VC:AKU-AH']() > 0);
  assert.ok(defs['VC:AKU-HAVA']() > 0);
  assert.ok(defs['VC:DCARK-E']() > 0);
  // CSV
  const csv = await exportScCsv();
  assert.match(csv, /^t_ms;i_A\r\n/);
  assert.equal(saved.length, 1);
  assert.match(saved[0][0], /_dc_kisadevre\.csv$/);
});

test('salt okuma: dcRead proje verisi oluşturmaz; normalleştirme bozuk veriyi onarır', async () => {
  const { project } = await setup();
  const r = dcRead();
  assert.equal(project.ext?.[KEY], undefined);
  assert.equal(r.sc.sources.length, 2);
  project.ext = { [KEY]: { sc: { sources: [{ kind: 'zzz' }, null] }, batt: { chem: 'yok' } } };
  const st = dcState();
  assert.equal(st.sc.sources.length, 1);
  assert.equal(st.sc.sources[0].kind, 'battery');
  assert.equal(st.batt.chem, 'PbA-VRLA');
  assert.equal(project.ext[KEY], st, 'yerinde saklanır');
});
