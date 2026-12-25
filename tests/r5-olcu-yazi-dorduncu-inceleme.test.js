// Ölçü / yazı / kılavuz araçlarının dördüncü bağımsız incelemesinde bulunan kusurların gerileme testleri
// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';
import '../src/ext/dxfpass.js';
import { dimOverrideTool, dimStyleCl, dimStyleManager } from '../src/ext/dimstyle.js';
import { _test as annot, mleaderStyleDialog } from '../src/ext/annot.js';
import { dimCenterTool, dimSpaceTool } from '../src/ext/dimtools.js';
import { collectAt, mleaderAlignTool } from '../src/ext/mleadertools.js';
import { smartDimTool, dimDliTool } from '../src/ext/smartdim.js';
import { editTextEntity, newMText } from '../src/ext/textedit.js';
import '../src/ext/mtextcli.js';
import { spellDialog } from '../src/text/spellui.js';
import { spellIssues, applySpelling } from '../src/text/spell.js';
import { CadDocument } from '../src/document.js';
import { createStyle, dsState, propsFromStyle, normalizeStyle } from '../src/dimstyle.js';
import { nativizeDim } from '../src/dim/nativize.js';
import { buildMLeader, contentPoint, canNativize, layoutMLeader, styleTable } from '../src/mleader.js';
import { buildClip, planPaste, commitPaste } from '../src/clipboard/clip.js';
import { askMtextCorner } from '../src/text/mtextopts.js';
import { setHost, registry, getSysvar, setSysvar } from '../src/ext-api.js';
import { reopen, dims } from './_dimrt.mjs';

const P = (x, y) => ({ x, y, z: 0 });
const st = (v) => propsFromStyle(normalizeStyle({ DIMTXT: 2.5, DIMASZ: 2.5, DIMDEC: 2, ...v }, 'S'), {});
const lin = (v = {}, o = {}) => ({ type: 'DIMENSION', _native: true, layer: '0', colorIndex: 256, text: '', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(40, 0), definitionPoint: P(40, 15), ...st(v), ...o });
const ml = (tips, landing, text = 'A') => buildMLeader({ leaders: tips.map((p) => [p]), landing, text, style: { h: 2 }, props: { layer: '0', colorIndex: 256 } });
/** Dosyadan okunmuş gibi (VoltCAD verisi olmayan) MLEADER */
const foreign = (e) => { const x = structuredClone(e); delete x._ml; assert.ok(canNativize(x)); return x; };
const docOf = (...ents) => { const d = new CadDocument(); d.addEntities('t', ents); return d; };
const ents = (d) => d.order.map((id) => d.items.get(id).e);
/** Komut düzeneği; hit: hitTest'in döndüreceği kimlik */
function editor(doc, sel = []) {
  const log = [];
  const ed = { doc, sel: new Set(sel), log, hit: null, app: { message: (s) => log.push(String(s)), prompt() {} }, ucs: null, tool: null, cursor: [0, 0], tol: () => 1, selectionChanged() {}, setPrompt(s) { ed.prompt = s; }, requestOverlay() {},
    toU: (p) => p, toW: (p) => p, rotU: (p) => p, newEntityProps: () => ({ layer: '0', colorIndex: 256 }), dimProps: () => st({}), finishTool(m) { ed.done = true; if (m) log.push(m); }, r: { view: { s: 1 } },
    hitTest: (x, y, tol, f) => (ed.hit != null && (!f || f(doc.items.get(ed.hit))) ? ed.hit : null), defaultTextHeight: () => 2.5 };
  setHost({ app: ed.app, editor: ed, get doc() { return doc; }, get modelDoc() { return doc._model || doc; } });
  return ed;
}
// ------------------------------------------------------------ sahte arayüz
class El {
  constructor(tag, a = {}, kids = []) {
    this.tagName = tag.toUpperCase(); this.a = a; this.kids = []; this.on = {}; this.style = {}; this.value = a.value ?? ''; this.checked = !!a.checked; this.selected = !!a.selected;
    this.classList = { toggle() {} };
    for (const [k, v] of Object.entries(a)) if (k.startsWith('on') && typeof v === 'function') this.on[k.slice(2)] = [v];
    this.append(...kids);
    if (this.tagName === 'SELECT') { const o = this.options; this.value = (o.find((x) => x.selected) || o[0])?.value ?? ''; }
  }
  get options() { return this.kids.filter((k) => k.tagName === 'OPTION'); }
  append(...x) { this.kids.push(...x.flat(9).filter((k) => k != null)); }
  replaceChildren(...x) { this.kids = []; this.append(...x); if (this.tagName === 'SELECT') this.value = (this.options.find((o) => o.selected) || this.options[0])?.value ?? ''; }
  addEventListener(k, f) { (this.on[k] ||= []).push(f); }
  setAttribute(k, v) { this.a[k] = v; }
  focus() {} select() {}
  fire(k, ev = {}) { for (const f of this.on[k] || []) f(ev); }
  get textContent() { return this._t ?? this.kids.map((k) => (k instanceof El ? k.textContent : String(k))).join(''); }
  set textContent(v) { this._t = v; }
  all() { return [this, ...this.kids.flatMap((k) => (k instanceof El ? k.all() : []))]; }
}
const h = (tag, a, ...kids) => new El(tag, a || {}, kids);
/** Pencereyi açar; drive(form, tıkla) sonrası sonucu verir */
function dialogs(ed, drive, extra = {}) {
  setHost({ app: ed.app, editor: ed, get doc() { return ed.doc; }, get modelDoc() { return ed.doc; }, h, toast: (s) => ed.log.push(String(s)), ...extra,
    openDlg: (fn) => new Promise((resolve) => { const f = new El('form'); fn(f, resolve, () => {}); const click = (s) => { const b = f.all().find((x) => x.tagName === 'BUTTON' && x.textContent === s); assert.ok(b, `düğme: ${s}`); b.fire('click'); }; drive(f, click); }) });
}

test('paftadaki ölçü modelin ölçü stilini bulur (düzenlenince Standard\'a dönmez)', async () => {
  const d = new CadDocument();
  createStyle(dsState(d).tbl, 'TEK');
  Object.assign(dsState(d).tbl.TEK, { DIMTXT: 7, DIMASZ: 3, DIMDEC: 3 });
  d.addEntities('t', [{ ...lin(), ...propsFromStyle(dsState(d).tbl.TEK) }]);
  const r = await reopen(d), e = dims(r)[0];
  assert.ok(!e._native);
  const L = { name: 'P1', entities: [structuredClone(e)], viewports: [] }, pd = r.paperDoc(L);
  const a = nativizeDim(r, e), b = nativizeDim(pd, e);
  assert.equal(a._dimTxt, 7);
  assert.deepEqual([b.styleName, b._dimTxt, b._dimAsz, b._prec], [a.styleName, 7, 3, 3]);
});

test('DIMCENTER paftada da stilin DIMCEN değerini kullanır', () => {
  const d = new CadDocument();
  dsState(d).tbl.Standard = normalizeStyle({ DIMCEN: 4 }, 'Standard');
  const c = { type: 'CIRCLE', layer: '0', colorIndex: 256, center: P(0, 0), radius: 50 };
  const len = (doc) => { const ed = editor(doc); ed.hit = [...doc.items.keys()][0]; const tl = dimCenterTool(ed); tl.start?.(tl); tl.onPoint([50, 0]); return ents(doc).filter((e) => e.type === 'LINE').map((l) => Math.hypot(l.endPoint.x - l.startPoint.x, l.endPoint.y - l.startPoint.y)); };
  d.addEntities('t', [structuredClone(c)]);
  const pd = d.paperDoc({ name: 'P1', entities: [structuredClone(c)], viewports: [] });
  const a = len(d);
  assert.ok(a.length >= 2);
  assert.deepEqual(len(pd), a);
});

test('DIMSPACE atladığı (paralel olmayan) dosya ölçüsünü değiştirmez', async () => {
  const r = await reopen(docOf(lin(), lin({}, { definitionPoint: P(40, 17) }), lin({}, { rotationAngle: Math.PI / 2, subDefinitionPoint2: P(0, 40), definitionPoint: P(-12, 40) })));
  const [b, p, q] = r.order, was = JSON.stringify(r.items.get(q).e), ed = editor(r);
  ed.hit = b;
  const tl = dimSpaceTool(ed); tl.start?.(tl);
  tl.onPoint([0, 0]);
  tl.spec.onSelection([p, q]);
  tl.onValue('10');
  assert.ok(ed.log.some((s) => /1 ölçü tabana paralel değil/.test(s)), ed.log.join('|'));
  assert.equal(JSON.stringify(r.items.get(q).e), was);
  assert.ok(r.items.get(p).e._native);
});

test('DIMDLI çizimi kaydedilmemiş sayar', () => {
  const d = new CadDocument(); dsState(d);
  const ed = editor(d); d.dirty = false;
  dimDliTool(ed).onValue('12');
  assert.equal(dsState(d).ovr.DIMDLI, 12);
  assert.equal(d.dirty, true);
});

test('DIM: zincirde geri alınan ölçü sayılmaz ve ikinci kez geri alınmaz; yarım kalan açı sorusu sıfırlanır', () => {
  const d = docOf(lin()), ed = editor(d), tt = smartDimTool(ed);
  ed.tool = tt;
  tt.onValue('C');
  const sub = ed.tool;
  sub.onPoint([60, 0]); sub.onPoint([80, 0]);
  assert.equal(dims(d).length, 3);
  sub.onValue('U');
  assert.equal(dims(d).length, 2);
  sub.finish(); sub.finish();
  assert.equal(ed.tool, tt);
  assert.equal(tt.count, 1);
  tt.onValue('U');
  assert.equal(dims(d).length, 1, 'kalan ölçü geri alınır');
  assert.equal(tt.count, 0);
  tt.onPoint([0, 0]); tt.onPoint([10, 0]); tt.onValue('R'); tt.onValue('U');
  ed.done = false; tt.finish();
  assert.equal(ed.done, true, 'Enter komutu bitirir');
});

test('DIMOVERRIDE ve -DIMSTYLE Uygula: çevrilemeyen ölçü bildirilir, tabloda olmayan yazı stili / blok kabul edilmez', () => {
  const bad = { type: 'DIMENSION', layer: '0', dimensionType: 0, definitionPoint: P(1, 1) }; // uzatma noktaları yok
  const d = docOf(lin(), bad), ed = editor(d, d.order);
  let tv = dimOverrideTool(ed);
  tv.onValue('DIMTXSTY'); tv.onValue('YOKSTIL');
  assert.ok(ed.log.some((s) => s.includes('YOKSTIL')), 'uyarı');
  assert.equal(tv.st, 'val');
  tv.onValue('.');
  tv.onValue('DIMBLK'); tv.onValue('YOKBLOK');
  assert.equal(tv.st, 'val');
  tv.onValue('ArchTick');
  tv.finish();
  assert.ok(ed.log.some((s) => /1 ölçü .*atlandı/.test(s)), ed.log.join('|'));
  assert.equal(ents(d)[0]._dv.DIMBLK, '_ARCHTICK');
  ed.log.length = 0; ed.sel = new Set(d.order);
  tv = dimStyleCl(ed); tv.onValue('A');
  assert.ok(ed.log.some((s) => /1 ölçü .*atlandı/.test(s)), ed.log.join('|'));
});

test('MLEADERCOLLECT geri alınınca dosyadan gelen MLEADER özgün hâline döner', () => {
  const d = docOf(foreign(ml([[0, 0]], [10, 10])), foreign(ml([[0, -20]], [10, -10], 'B'))), was = JSON.stringify(ents(d)), ed = editor(d);
  const ids = [...d.order];
  const nat = ids.map((id) => { const x = structuredClone(d.items.get(id).e); x._ml = { v: 1, style: 'Standard', kind: 'mtext' }; return x; });
  assert.ok(!collectAt(ed, ids, nat, { mode: 'vertical', wrap: 0, keep: false }).error);
  assert.equal(d.items.size, 1);
  d.undo();
  assert.equal(JSON.stringify(ents(d)), was);
});

test('AIMLEADEREDITREMOVE dosyadan gelen MLEADER\'da da kılavuz kaldırır (MLEADEREDIT gibi)', () => {
  const d = docOf(foreign(ml([[0, 0], [0, 20]], [30, 10]))), ed = editor(d, d.order);
  const tv = registry.tools.mleaderremove(ed);
  tv.onPoint([0, 20]);
  assert.equal(ents(d)[0].leaderSections[0].leaderLines.length, 1, ed.log.join('|'));
});

test('MLEADERALIGN Aralık: boş Enter 0 sayılmaz (kılavuzlar üst üste yığılmaz)', () => {
  const d = docOf(ml([[0, 0]], [10, 10]), ml([[0, -20]], [14, -10]), ml([[0, -40]], [7, -30])), ed = editor(d, d.order), tv = mleaderAlignTool(ed);
  tv.onValue('O'); tv.onValue('S'); tv.finish();
  ed.hit = d.order[0];
  tv.onPoint([10, 10]);
  const c = contentPoint(ents(d)[0]);
  tv.onPoint([c[0], c[1] - 50]);
  assert.equal(new Set(ents(d).map((e) => Math.round(contentPoint(e)[1]))).size, 3);
});

test('MLEADER: stil sorusunda Enter geçerli stili kabul eder, komutu bitirmez', async () => {
  const ed = editor(new CadDocument()), tv = annot.mleaderTool(ed);
  tv.onValue('ST');
  await tv.finish();
  assert.equal(tv.phase, 'tip');
  assert.ok(!ed.done);
});

test('MLEADERSTYLE: boşaltılan sayı alanı 0 olmaz; İptal geçerli stili değiştirmez; ad büyük / küçük harfe duyarsız', async () => {
  const d = new CadDocument(), ed = editor(d), was = getSysvar('CMLEADERSTYLE', 'Standard');
  setSysvar('CMLEADERSTYLE', 'Standard');
  const input = (f, label) => f.all().find((x) => x.tagName === 'LABEL' && x.textContent.startsWith(label)).all().find((x) => x.tagName === 'INPUT');
  try {
    styleTable(d).Standard.h = 3.5;
    dialogs(ed, (f, click) => {
      const n = input(f, 'En çok nokta'), y = input(f, 'Yazı yüksekliği');
      for (const x of [n, y]) { x.value = ''; x.fire('change'); }
      assert.equal(y.value, '3.5');
      y.value = '-4'; y.fire('change');
      click('Tamam');
    });
    await mleaderStyleDialog(ed);
    assert.deepEqual([styleTable(d).Standard.maxPts, styleTable(d).Standard.h], [2, 3.5]);
    dialogs(ed, (f, click) => {
      const nm = f.all().find((x) => x.a.placeholder === 'Yeni stil adı');
      nm.value = 'standard'; click('Kopyala');
      assert.ok(ed.log.includes('Bu adda stil var'));
      nm.value = 'YENI'; click('Kopyala'); click('Geçerli yap'); click('İptal');
    });
    await mleaderStyleDialog(ed);
    assert.equal(getSysvar('CMLEADERSTYLE', 'Standard'), 'Standard');
    dialogs(ed, (f, click) => { f.all().find((x) => x.a.placeholder === 'Yeni stil adı').value = 'YENI'; click('Kopyala'); click('Geçerli yap'); click('Tamam'); });
    await mleaderStyleDialog(ed);
    assert.equal(getSysvar('CMLEADERSTYLE', 'Standard'), 'YENI');
  } finally { setSysvar('CMLEADERSTYLE', was); }
});

test('panoya alınan ölçü ve kılavuz, ok bloklarını ve yazı stillerini de taşır; geri alınca kalkar', () => {
  const d = new CadDocument(), arrow = (name) => ({ name, basePoint: P(0, 0), entities: [{ type: 'LINE', layer: '0', colorIndex: 0, startPoint: P(0, 0), endPoint: P(-1, 0) }] });
  for (const n of ['OKUM', 'MLOK']) d.blocks.set(n, arrow(n));
  for (const n of ['TEKNIK', 'MLYAZI']) d.textStyles.set(n, { name: n, font: 'arial.ttf', widthFactor: 0.8 });
  d.addEntities('t', [lin({ DIMBLK: 'OKUM', DIMTXSTY: 'TEKNIK' }), { ...ml([[0, 0]], [10, 10]), _mlr: { arrow: 'MLOK', tstyle: 'MLYAZI' } }]);
  const t = new CadDocument(), clip = buildClip(d, [...d.order]), plan = planPaste(t, clip);
  commitPaste(t, plan, [0, 0]);
  assert.deepEqual([t.blocks.has('OKUM'), t.blocks.has('MLOK'), t.textStyles.has('TEKNIK'), t.textStyles.has('MLYAZI')], [true, true, true, true]);
  t.undo();
  assert.deepEqual([t.blocks.has('OKUM'), t.textStyles.has('TEKNIK')], [false, false]);
});

test('gizlenmiş (tek boşluk) ölçü yazısı penceresinde Tamam yazıyı geri getirmez', async () => {
  const d = docOf(lin({}, { text: ' ' })), ed = editor(d);
  dialogs(ed, (f, click) => click('Tamam'));
  await editTextEntity({ app: ed.app, editor: ed, h, openDlg: (fn) => new Promise((res) => { const f = new El('form'); fn(f, res, () => {}); f.all().find((x) => x.tagName === 'BUTTON' && x.textContent === 'Tamam').fire('click'); }) }, d.order[0]);
  assert.equal(ents(d)[0].text, ' ');
});

test('SPELL: denetlenemeyen yazı varken "hata yok" demekle yetinmez; ölçü ve MLEADER yazısı da denetlenir', async () => {
  const d = new CadDocument(); d.addLayer('K');
  const T = (text, layer = '0') => ({ type: 'TEXT', layer, text, startPoint: P(0, 0), endPoint: P(0, 0), textHeight: 2.5, rotation: 0, halign: 0, valign: 0 });
  d.addEntities('t', [T('pano'), T('sigrota', 'K')]);
  d.layers.get('K').locked = true;
  const ed = editor(d);
  await spellDialog({ h, openDlg: () => null }, ed);
  assert.ok(ed.log.some((s) => /1 yazı denetlenmedi/.test(s)), ed.log.join('|'));
  const d2 = docOf(lin({}, { text: '<> yanlız' }), ml([[0, 0]], [10, 10], 'sigrota')), ed2 = editor(d2);
  await spellDialog({ h, openDlg: (fn) => new Promise((res) => { const f = new El('form'); fn(f, res, () => {}); f.all().find((x) => x.tagName === 'BUTTON' && x.textContent === 'Değiştir').fire('click'); f.all().find((x) => x.tagName === 'BUTTON' && x.textContent === 'Değiştir').fire('click'); }) }, ed2);
  assert.equal(ents(d2)[0].text, '<> yalnız');
  assert.equal(ents(d2)[1].textContent, 'sigorta');
});

test('MTEXT karşı köşe istemi: Stil seçeneği geçerli yazı stilini gösterir', () => {
  const d = new CadDocument(); d.textStyles.set('TEKNIK', { name: 'TEKNIK' }); d.header = { ...d.header, TEXTSTYLE: 'TEKNIK' };
  const ed = editor(d), tl = {};
  askMtextCorner(ed, tl, 'MTEXT', [0, 0], {}, () => {});
  tl.spec.onKeyword('style');
  assert.equal(tl.spec.defaultText, 'TEKNIK');
});

test('yeni MTEXT: düzenleyicide yapılan seçim istemdeki seçeneğin üstüne yazar, dokunulmayan seçenek kalır', () => {
  const e = newMText({ layer: '0', insertionPoint: P(0, 0), rectWidth: 50, rotation: 0, styleName: 'A' }, { style: 'A', attach: 5, spacing: 2, rotation: 1 }, { text: 'x', height: 3, style: 'B', attachmentPoint: 9, lineSpacing: 2, lineSpacingStyle: 1 });
  assert.deepEqual([e.styleName, e.attachmentPoint, e.lineSpacing, e.rotation, e.textHeight], ['B', 9, 2, 1, 3]);
});

test('DIMOVERRIDE dosyadan gelen, stili tabloda olmayan ölçünün boyunu ve hanesini korur', async () => {
  const r = await reopen(docOf(lin({ DIMTXT: 5, DIMDEC: 3 }))), ed = editor(r, r.order);
  delete r._dimStyles;
  const tv = dimOverrideTool(ed);
  tv.onValue('DIMSE1'); tv.onValue('1'); tv.finish();
  const e = dims(r)[0];
  assert.deepEqual([e._dv.DIMSE1, e._dimTxt, e._prec], [1, 5, 3]);
});

test('DIMSTYLE penceresi güncelleyemediği dosya ölçüsünü bildirir', async () => {
  const d = docOf({ type: 'DIMENSION', layer: '0', dimensionType: 0, definitionPoint: P(1, 1), styleName: 'TEK' }), ed = editor(d);
  createStyle(dsState(d).tbl, 'TEK'); dsState(d).cur = 'TEK';
  const old = globalThis.document; globalThis.document = { createElementNS: (_, n) => new El(n) };
  try {
    dialogs(ed, (f, click) => {
      const x = f.all().find((q) => q.id === 'dst-v-DIMTXT'); assert.ok(x);
      x.value = '6'; x.fire('change'); click('Tamam');
    });
    await dimStyleManager(ed);
  } finally { globalThis.document = old; }
  assert.equal(dsState(d).tbl.TEK.DIMTXT, 6);
  assert.ok(ed.log.some((s) => /1 ölçü .*atlandı/.test(s)), ed.log.join('|'));
});

test('sola bakan MLEADER yazısı düzeltilince iniş çizgisine göre yeniden yerleşir', () => {
  const d = docOf(ml([[50, 0]], [30, 10], 'sigrota topraklma kabloo birkaçtane')), id = d.order[0], n = applySpelling(d, spellIssues(d).map((m) => ({ ...m, replacement: m.suggestion + 'xxx' })), 'y');
  assert.equal(n, 4);
  const e = d.items.get(id).e, x = structuredClone(e);
  layoutMLeader(x, d.blocks);
  assert.ok(Math.abs(x.textAnchor.x - e.textAnchor.x) < 1e-9, `${x.textAnchor.x} ≠ ${e.textAnchor.x}`);
});

test('-MTEXT geçerli yazı stilini ve sabit yüksekliğini kullanır (MTEXT gibi)', () => {
  const d = new CadDocument(); d.textStyles.set('TEKNIK', { name: 'TEKNIK', fixedHeight: 4 }); d.header = { ...d.header, TEXTSTYLE: 'TEKNIK' };
  const ed = editor(d), tl = registry.tools.mtextcl(ed);
  ed.tool = tl; tl.start?.(tl);
  tl.onPoint([0, 0]); tl.onPoint([50, 20]);
  tl.onValue('deneme'); tl.finish();
  const e = ents(d)[0];
  assert.deepEqual([e.text, e.styleName, e.textHeight], ['deneme', 'TEKNIK', 4]);
});
