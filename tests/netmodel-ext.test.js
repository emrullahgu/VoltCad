// ISLETMEMODU / AGMODELI eklentisi (src/ext/netmodel.js): komutlar, .vcad kalıcılığı (docExt.net), geri al, diyalog, LISP
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { netOf, currentModel, activeTopology, commitNet, netDialog } from '../src/ext/netmodel.js';
import { CadDocument } from '../src/document.js';
import { Lisp, show } from '../src/lisp.js';
import { suggestModes } from '../src/net/opmodes.js';
import { buildNetModel } from '../src/net/model.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

function setup() {
  const doc = new CadDocument();
  const project = buildingProject();
  const msgs = [], dialogs = [], saved = [];
  const mk = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids, replaceChildren(...k) { this.kids = k.flat(); }, append(...k) { this.kids.push(...k.flat()); } });
  const h = (tag, attrs, ...kids) => mk(tag, attrs, kids.flat());
  const H = {
    app: { message: (m) => msgs.push(m) }, editor: { run() {} }, renderer: { request() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast: (m) => msgs.push(m),
    openDlg: (build) => new Promise((resolve) => { const f = mk('form', {}, []); build(f, resolve, () => {}); dialogs.push(f); resolve(null); }),
    project: () => project, saveProject() {}, saveBlob: (...a) => saved.push(a),
  };
  setHost(H);
  return { doc, project, H, msgs, dialogs, saved };
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(text).join('') : (n.kids || []).map(text).join(''));
const find = (n, pred, out = []) => { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; };

test('komut adları, menü ve kalıcılık kancası kayıtlı', () => {
  for (const c of ['ISLETMEMODU', 'İŞLETMEMODU', 'OPMODE', 'OPMODES', 'AGMODELI', 'NETMODEL', 'TOPRAKLAMADENETIM', 'EARTHINGCHECK']) assert.ok(registry.commands[c], c);
  assert.equal(registry.commands.ISLETMEMODU, 'netopmodes');
  assert.ok(registry.actions.netopmodes && registry.actions.netmodel && registry.actions.netearthcheck);
  assert.ok(registry.menu.some((m) => /ISLETMEMODU/.test(m.label)));
  assert.ok(registry.nativeHooks.some((k) => k.key === 'net'));
});

test('.vcad: doc.net docExt.net olarak yazılır ve geri yüklenir; boşsa yazılmaz', () => {
  const { doc } = setup();
  assert.equal(doc.toNative().docExt.net, undefined);
  doc.net = buildingNet();
  const o = JSON.parse(JSON.stringify(doc.toNative()));
  assert.equal(o.docExt.net.sources.length, 2);
  assert.equal(o.docExt.net.cep.bus, 'ADP-A');
  const d2 = new CadDocument();
  d2.loadNative(o, 'x.vcad');
  assert.deepEqual(netOf(d2), netOf(doc));
  // ağ verisi olmayan dosya önceki modeli temizler
  d2.loadNative(JSON.parse(JSON.stringify(new CadDocument().toNative())), 'y.vcad');
  assert.equal(d2.net, null);
});

test('commitNet tek geri alma adımıdır; model ve etkin mod topolojisi', () => {
  const { doc } = setup();
  const net = buildingNet();
  net.modes = suggestModes(buildNetModel({ project: buildingProject(), net }));
  net.activeMode = 'EM-G1';
  commitNet(net, 'test');
  assert.equal(doc.net.modes.length, 4);
  const M = currentModel();
  assert.deepEqual(M.sources, ['TR', 'SRC:TR2', 'SRC:G1']);
  const { T, A } = activeTopology();
  assert.equal(T.mode.id, 'EM-G1');
  assert.equal(A.counts.error, 0);
  doc.undo();
  assert.equal(doc.net, null);
  doc.redo();
  assert.equal(doc.net.activeMode, 'EM-G1');
});

test('diyalog: üç görünüm, öneri düğmesi taslağa mod ekler, Kaydet doc.net\'e yazar, CSV', async () => {
  const { doc, dialogs, saved } = setup();
  doc.net = buildingNet();
  await netDialog('modes');
  const f = dialogs.at(-1);
  assert.match(text(f), /Kayıtlı işletme modu yok/);
  const btn = (label) => find(f, (n) => n.tag === 'button' && text(n) === label)[0];
  btn('Önerilen modları ekle').attrs.onclick();
  assert.equal(find(f, (n) => n.tag === 'input' && n.attrs.value === 'G1 ile acil besleme').length, 1);
  assert.match(text(f), /kaydedilmemiş/);
  assert.equal(doc.net.modes.length, 0, 'kaydetmeden belge değişmez');
  btn('Kaydet').attrs.onclick();
  assert.equal(doc.net.modes.length, 4);
  btn('CSV').attrs.onclick();
  assert.match(saved.at(-1)[0], /_isletme_modlari\.csv$/);
  // matris hücresi: tıklamak normal durumu tersine çevirir
  const cell = find(f, (n) => n.tag === 'td' && typeof n.attrs.onclick === 'function')[0];
  cell.attrs.onclick();
  assert.match(text(f), /kaydedilmemiş/);
  // model ve denetim görünümleri
  find(f, (n) => n.tag === 'button' && text(n) === 'Kaynaklar ve sistem')[0].attrs.onclick();
  assert.match(text(f), /Merkezi topraklama noktası/);
  assert.match(text(f), /\+ Jeneratör/);
  find(f, (n) => n.tag === 'button' && /^Denetim/.test(text(n)))[0].attrs.onclick();
  assert.match(text(f), /Besleme yolları/);
  assert.match(text(f), /444\.4\.6/);
});

test('diyalog: CEP silinince denetimde hata görünür', async () => {
  const { doc, dialogs } = setup();
  const n = buildingNet(); n.cep.bus = ''; doc.net = n;
  await netDialog('check');
  assert.match(text(dialogs.at(-1)), /merkezi topraklama noktası \(CEP\) tanımlanmamış/);
});

test('LISP: vc:opmode-list / vc:opmode / vc:opmode-set', async () => {
  const { doc } = setup();
  const net = buildingNet();
  net.modes = suggestModes(buildNetModel({ project: buildingProject(), net }));
  doc.net = net;
  const host = { doc, editor: { sel: new Set(), currentLayer: '0' }, print() {} };
  const lisp = new Lisp(host);
  for (const fn of registry.lispInstallers) { try { fn(lisp, host); } catch { /* DOM gerektiren eklentiler */ } }
  const ev = async (s) => show(await lisp.evalString(s));
  assert.equal(await ev('(vc:opmode-list)'), '("NORMAL" "OUT-TR" "OUT-TR2" "EM-G1")');
  assert.equal(await ev('(vc:opmode)'), '"NORMAL"');
  assert.equal(await ev('(vc:opmode-set "EM-G1")'), 'T');
  assert.equal(await ev('(vc:opmode)'), '"EM-G1"');
  assert.equal(await ev('(vc:opmode-set "YOK")'), 'nil');
});
