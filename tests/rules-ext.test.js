// Kural motoru eklentileri (src/ext/rules.js, src/ext/messages.js): sahte ana makineyle komutlar, palet, yakınlaş/seç,
// yok saymanın kalıcılığı (.vcad yerel kancası, proje, DXF XDATA), canlı denetim ve CSV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, notifyCommit, getSysvar, setSysvar } from '../src/ext-api.js';
import { R, runCheck, ignore, unignore, docState, saveNative, loadNative, addUserPack, removeUserPack, clearIgnores, schedule, cancelSchedule, packJson, ignoreStore } from '../src/ext/rules.js';
import { F, goTo, visibleFindings, liveIdsOf } from '../src/ext/messages.js';
import { getPack } from '../src/rules.js';
import { entityXdataItems } from '../src/dxfcompat.js';
import { fixture } from './netgraph-fixtures.js';

function setup() {
  const fx = fixture();
  const { doc } = fx;
  const msgs = [], saved = [], zooms = [];
  const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat() });
  const ed = {
    doc, sel: new Set(), selectionChanged() {},
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; if (registry.tools[n]) this.tool = registry.tools[n](this); else registry.actions[n]?.(this, {}); },
  };
  const project = { ...fx.project, ext: {} };
  const H = {
    app: { inLayout: false, message: (m) => msgs.push(m) }, editor: ed, renderer: { request() {}, zoomBox: (b) => zooms.push(b) },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast: (m) => msgs.push(m),
    openDlg: (build) => new Promise((resolve) => { const f = { items: [], append(...x) { this.items.push(...x); } }; build(f, resolve, () => {}); resolve(null); }),
    project: () => project, saveProject() {}, saveBlob: (...a) => saved.push(a), fmt: String,
  };
  ed.app = H.app;
  cancelSchedule();
  R.findings = []; R.everRun = false; R.ctx = null;
  setHost(H);
  return { ...fx, ed, H, msgs, saved, zooms, project };
}
const text = (node) => (node == null ? '' : typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : (node.kids || []).map(text).join(''));
const findAll = (node, pred, out = []) => { if (node && typeof node === 'object') { if (pred(node)) out.push(node); for (const k of node.kids || []) findAll(k, pred, out); } return out; };

test('komut adları, menü, sekme, sistem değişkeni ve yerel kanca kayıtları', () => {
  for (const c of ['KURALDENETIM', 'KURALDENETİM', 'RULECHECK', 'CHECKRULES', 'MESAJLAR', 'MESSAGES', 'KURALCANLI', 'RULESLIVE', 'KURALLAR', 'RULEPACKS', 'KURALYUKLE', 'RULELOAD', 'MESAJCSV', 'MESSAGESCSV', 'YOKSAYSIFIRLA', 'RULEIGNORERESET']) assert.ok(registry.commands[c], c);
  assert.equal(registry.commands.MESAJLAR, 'messages');
  assert.ok(registry.actions.rulecheck && registry.actions.messages);
  assert.ok(registry.tabs.some((t) => t.key === 'messages'));
  assert.ok(registry.menu.some((m) => /KURALDENETIM/.test(m.label)));
  assert.ok(registry.nativeHooks.some((k) => k.key === 'rules'));
  assert.ok(registry.xdataFields.some((x) => x.key === '_ruleIgn'));
  assert.equal(getSysvar('RULELIVE'), 1);
});

test('KURALDENETIM: bulgular, özet ileti; palet çizimi ve süzgeç', () => {
  const { ed, msgs, H } = setup();
  ed.run('KURALDENETIM');
  assert.ok(R.everRun && R.findings.length > 10);
  assert.match(msgs.at(-1), /^Kural denetimi: \d+ hata, \d+ uyarı, \d+ bilgi/);
  const el = { replaceChildren(...k) { this.kids = k; }, kids: [] };
  F.severities = new Set(['error', 'dimfail', 'warning', 'info', 'unchecked']); F.state = 'open'; F.pack = ''; F.text = '';
  registry.tabs.find((t) => t.key === 'messages').render(el);
  const t = text(el);
  assert.match(t, /Denetle/);
  assert.match(t, /Sürücü çakışması/);
  assert.match(t, /Yok say/);
  // yalnız hatalar
  F.severities = new Set(['error']);
  assert.ok(visibleFindings().every((f) => f.severity === 'error'));
  F.severities = new Set(['error', 'dimfail', 'warning', 'info', 'unchecked']);
  F.pack = 'drawing';
  assert.ok(visibleFindings().every((f) => f.pack === 'drawing'));
  F.pack = '';
  assert.ok(H);
});

test('satıra tıklama: nesneleri seçer ve yakınlaşır; çizimde karşılığı yoksa yerini bildirir', () => {
  const { ed, msgs, zooms, id } = setup();
  runCheck();
  const dc = R.findings.find((f) => f.code === 'NET.DRIVERCONFLICT');
  const n = goTo(dc);
  assert.ok(n >= 2);
  assert.equal(ed.sel.size, n);
  assert.equal(zooms.length, 1);
  // pano/devre bulgusu: bağlantı grafiğinden devrenin sembolleri
  const sel = R.findings.find((f) => f.code === 'PNL.SEL' && f.refs.panel === 'TP-1' && f.refs.circuit === '1');
  assert.ok(sel, 'TP-1/1 seçicilik bulgusu');
  goTo(sel);
  assert.ok(ed.sel.has(id.s1) && ed.sel.has(id.s2) && ed.sel.has(id.s3));
  // kimliği değişmiş nesne UID ile bulunur
  const lay = R.findings.find((f) => f.code === 'DRW.LAYER');
  lay.refs.ents = lay.refs.ents.map((r) => ({ ...r, id: 999999 }));
  assert.equal(liveIdsOf(lay).length, 1);
  const calc = R.findings.find((f) => f.code === 'PNL.CALC');
  assert.equal(goTo(calc), 0);
  assert.match(msgs.at(-1), /çizimde karşılığı yok/);
});

test('yok say → kalıcı: .vcad yerel kancası, proje verisi ve DXF XDATA', () => {
  const { doc, project } = setup();
  runCheck();
  const lay = R.findings.find((f) => f.code === 'DRW.LAYER');
  const pnl = R.findings.find((f) => f.code === 'NET.EMPTYCIRCUIT');
  ignore(lay); ignore(pnl);
  assert.equal(lay.state, 'ignored');
  assert.equal(R.counts.ignored, 2);
  assert.ok(doc.dirty);
  // pano kapsamlı (UID'siz) yok sayma proje verisine de yazılır
  assert.ok(project.ext.rules.ignored[pnl.id]);
  assert.ok(!project.ext.rules.ignored[lay.id]);
  // .vcad
  const data = JSON.parse(JSON.stringify(saveNative(doc)));
  assert.ok(data.ignored[lay.id] && data.ignored[pnl.id]);
  // DXF XDATA: nesnenin UID'sine bağlı kimlikler
  const uid = lay.refs.uids[0];
  const ent = [...doc.items.values()].find((it) => it.e.uid === uid).e;
  const items = entityXdataItems(doc, ent, new Map());
  const k = items.findIndex(([c, v]) => c === 1000 && v === '_ruleIgn');
  assert.ok(k >= 0);
  assert.equal(items[k + 1][1], lay.id);
  const xf = registry.xdataFields.find((x) => x.key === '_ruleIgn');
  const other = { items: new Map() };
  xf.set({ uid }, items[k + 1][1], other);
  assert.ok(docState(other).ignore.items[lay.id]);
  // yeniden yükleme: yeni belge durumu
  loadNative(doc, data);
  runCheck();
  assert.equal(R.findings.find((f) => f.id === lay.id).state, 'ignored');
  // geri al
  unignore(R.findings.find((f) => f.id === lay.id));
  assert.equal(R.findings.find((f) => f.id === lay.id).state, 'open');
  assert.equal(clearIgnores(), 1);
  assert.equal(Object.keys(project.ext.rules.ignored).length, 0);
  assert.equal(saveNative(doc), undefined, 'boş durum yazılmaz');
});

test('yeni dosya yüklemesi: önceki çizimin yok saymaları taşınmaz; .vcad / DXF ile gelenler korunur', () => {
  const { doc } = setup();
  runCheck();
  const lay = R.findings.find((f) => f.code === 'DRW.LAYER');
  ignore(lay);
  const data = JSON.parse(JSON.stringify(saveNative(doc)));
  // DXF (XDATA'sız) yükleme: aynı belge nesnesine başka çizim
  doc.emit('load');
  assert.equal(Object.keys(docState(doc).ignore.items).length, 0);
  assert.equal(R.findings.length, 0, 'eski bulgular "düzeldi" sayılmaz');
  // .vcad yükleme: yerel kanca durumu kurar, load olayı korur
  loadNative(doc, data);
  doc.emit('load');
  assert.ok(docState(doc).ignore.items[lay.id]);
  // DXF XDATA yolu: önce eski durum temizlenir, sonra dosyadakiler eklenir
  docState(doc).ignore.items['ESKI.KOD@0000000'] = { code: 'ESKI.KOD', uids: [] };
  docState(doc).fresh = false;
  registry.xdataFields.find((x) => x.key === '_ruleIgn').set({ uid: lay.refs.uids[0] }, lay.id, doc);
  doc.emit('load');
  assert.deepEqual(Object.keys(docState(doc).ignore.items), [lay.id]);
  clearIgnores();
});

test('kullanıcı paketi .vcad içinde saklanır; paket / kural kapatma', () => {
  const { doc } = setup();
  const json = JSON.stringify({ id: 'ofis', name: 'Ofis', rules: [{ code: 'OFS.1', scope: 'entity', severity: 'info', applicability: [{ facet: 'entity', value: 'INSERT' }], requirements: [{ facet: 'attr', name: 'NOT', cardinality: 'required' }], message: '{block}: NOT yok' }] });
  assert.equal(addUserPack('{"id":"panel","rules":[{"code":"X","scope":"entity","requirements":[{"facet":"layer"}]}]}', doc).ok, false, 'yerleşik kimlik reddedilir');
  assert.equal(addUserPack('{"id":"x","rules":[{"code":"X","scope":"entity"}]}', doc).ok, false);
  const r = addUserPack(json, doc);
  assert.ok(r.ok);
  runCheck();
  assert.ok(R.findings.some((f) => f.code === 'OFS.1'));
  const data = JSON.parse(JSON.stringify(saveNative(doc)));
  assert.equal(data.userPacks[0].id, 'ofis');
  docState(doc).disabledRules.add('OFS.1');
  runCheck();
  assert.ok(!R.findings.some((f) => f.code === 'OFS.1'));
  docState(doc).disabledRules.clear();
  docState(doc).disabledPacks.add('net');
  runCheck();
  assert.ok(!R.findings.some((f) => f.pack === 'net'));
  const saved = JSON.parse(JSON.stringify(saveNative(doc)));
  assert.deepEqual(saved.disabledPacks, ['net']);
  // başka belgeye yükleme paketi kurar
  assert.ok(removeUserPack('ofis', doc));
  assert.equal(getPack('ofis'), null);
  loadNative(doc, saved);
  assert.ok(getPack('ofis')?.user);
  assert.ok(docState(doc).disabledPacks.has('net'));
  loadNative(doc, null);
  assert.equal(getPack('ofis'), null);
  assert.match(packJson(getPack('panel')), /"check": "js"/);
  assert.equal(JSON.parse(packJson(getPack('drawing'))).rules.length, 3);
});

test('canlı denetim: değişiklik kancası gecikmeli yeniden denetler; RULELIVE = 0 kapatır', async () => {
  const { doc, ed, msgs } = setup();
  runCheck();
  const n0 = R.findings.filter((f) => f.code === 'DRW.LAYER').length;
  const ids = doc.addEntities('yeni', [{ type: 'INSERT', layer: '0', colorIndex: 256, name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: 50000, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [{ tag: 'PANO', text: 'TP-1' }] }]);
  assert.ok(ids.length === 1);
  // document.commit kancayı zaten çağırdı; kısa gecikmeyle yeniden kur
  assert.equal(schedule(5), true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(R.findings.filter((f) => f.code === 'DRW.LAYER').length, n0 + 1);
  ed.run('KURALCANLI');
  assert.equal(getSysvar('RULELIVE'), 0);
  assert.match(msgs.at(-1), /KAPALI/);
  assert.equal(schedule(5), false);
  notifyCommit(doc, 'commit', { label: 'x', changes: [] });
  setSysvar('RULELIVE', 1);
  cancelSchedule();
});

test('MESAJCSV: görünen bulgular CSV olarak kaydedilir', () => {
  const { ed, saved } = setup();
  ed.run('MESAJCSV');
  assert.equal(saved.length, 1);
  const [name, body, mime] = saved[0];
  assert.match(name, /-mesajlar\.csv$/);
  assert.equal(mime, 'text/csv');
  assert.ok(body.startsWith('﻿'));
  assert.ok(body.split('\r\n').length > 10);
  assert.ok(ignoreStore());
});
