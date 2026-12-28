// Metin denetimi: eski seçenek sözcükleri, "Frekans çevirici" sayımı, 1,05·In metni, ön kontrolde hata / uygulanmadı ayrımı,
// yük akışı çözülemeyince PANO notu
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchKeyword, keywordConflicts } from '../src/prompt.js';
import { INSERT_KW_SETS } from '../src/block/inserttool.js';
import { sourceDevices, sourceNotes } from '../src/boq.js';
import { runPrecheck, precheckContext, registerPrecheckCheck, precheckCsv, statusText } from '../src/precheck.js';
import { buildPrecheckPdf } from '../src/precheckreport.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { computeProject, panelStatus, panelCsv, setPanelLoad, examplePanel } from '../src/panel.js';
import { panelLineLoad } from '../src/net/loadflow.js';
import { loadFlowNote, panelLevelIssues } from '../src/rules/panel-level.js';
import { setHost, registry } from '../src/ext-api.js';
import { installDom, makeHost, h } from './_dom.js';
import { CadDocument } from '../src/document.js';

const id = (s) => s, fill = (s, p) => s.replace(/\{(\w+)\}/g, (m, k) => p?.[k] ?? m);
const check = (res, code) => res.checks.find((c) => c.code === code);

test('-INSERT: kayıtlı betiklerdeki eski "Taban noktası" yanıtı yeni "Baz noktası" seçeneğini bulur', () => {
  const K = INSERT_KW_SETS[0];
  for (const s of ['Taban noktası', 'TABAN NOKTASI', 'taban', 'T', 'Baz noktası', 'BAZ', 'Basepoint', '_B']) assert.equal(matchKeyword(s, K, { lang: 'tr' })?.id, 'base', s);
  assert.deepEqual(INSERT_KW_SETS.flatMap(keywordConflicts), []);
  assert.match(readFileSync(new URL('../src/ext/vplayer.js', import.meta.url), 'utf8'), /tr: 'Dondurulmuş', id: 'frozen', alias: \['Donuk'\]/);
});

test('metraj: elle eklenen "Frekans çevirici" FV eviricisi sayılmaz; "FV evirici" sayılır', () => {
  const devs = sourceDevices(null, { sources: [{ id: 'S1', kind: 'pv', params: { Sr: 10 } }] });
  const n = (item) => sourceNotes(devs, [{ item }], fill).length;
  const base = sourceNotes(devs, [], fill).length;
  assert.equal(n('Frekans çevirici 7,5 kW'), base); assert.equal(n('FREKANS ÇEVİRİCİ'), base);
  assert.ok(n('FV evirici 10 kVA') > base); assert.ok(n('Inverter 10 kVA') > base);
});

test('1,05·In metni iki standart için de doğrudur: eski "cihazın açmama sınırı" sözü kalmadı', () => {
  for (const f of ['net/dimension.js', 'rules/panel-level.js', 'rules/panel-rows.js']) {
    const s = readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(s, /cihazın açmama sınırı/, f); assert.match(s, /IEC 60947-2: 1,05·In; IEC 60898-1: 1,13·In/, f);
  }
  for (const l of ['ar', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt-BR', 'ru', 'zh-CN']) {
    const o = JSON.parse(readFileSync(new URL(`../src/locales/${l}/u-rc7-guc.json`, import.meta.url), 'utf8')), k = Object.keys(o).find((x) => /60898-1: 1,13·In/.test(x));
    assert.match(o[k], /60947-2[\s\S]*1[.,]05·In[\s\S]*60898-1[\s\S]*1[.,]13·In/, l);
  }
});

const boom = { code: 'PRE.X.BOOM', cat: 'project', severity: 'error', title: 'Patlayan', run: () => { throw new Error('boom neden'); } };
const nothing = { code: 'PRE.X.NONE', cat: 'project', severity: 'error', title: 'Konusuz', run: () => null };
/** PDF'e yazılan metinler */
async function pdfTexts(res) {
  const T = [], P = PdfDoc.prototype, { para, table } = P;
  P.para = function (s, ...r) { T.push(String(s)); return para.call(this, s, ...r); };
  P.table = function (c, rows, ...r) { for (const x of rows) T.push((x.cells || x).join(' | ')); return table.call(this, c, rows, ...r); };
  try { await buildPrecheckPdf(res, {}); } finally { P.para = para; P.table = table; }
  return T;
}

test('ön kontrol: hata veren madde "kontrol edilemedi", konusu olmayan madde "uygulanmadı" (durum, CSV, PDF)', async () => {
  const off = [registerPrecheckCheck(boom), registerPrecheckCheck(nothing)];
  try {
    const res = runPrecheck({ doc: new CadDocument(), project: { list: [examplePanel()], meta: {} } });
    assert.equal(check(res, boom.code).status, 'error'); assert.equal(check(res, boom.code).error, 'boom neden');
    assert.equal(check(res, nothing.code).status, 'skip'); assert.equal(check(res, nothing.code).error, undefined);
    assert.notEqual(res.status, 'ready'); assert.match(statusText(res), /çalıştırılamadı: kontrol edilemedi/);
    const csv = precheckCsv(res).split('\r\n');
    assert.match(csv.find((s) => s.includes(boom.code)), /unchecked;.*kontrol edilemedi.*boom neden/); assert.ok(!csv.some((s) => s.includes(nothing.code)));
    const T = await pdfTexts(res);
    assert.ok(T.some((s) => s.includes(boom.code) && s.includes('KONTROL EDİLEMEDİ'))); assert.ok(T.some((s) => /PRE\.X\.BOOM çalıştırılamadı: boom neden/.test(s)));
    assert.ok(T.some((s) => s.includes(nothing.code) && s.includes('UYGULANMADI')));
    // boş projede de hata gizlenmez
    const bos = runPrecheck({}); assert.equal(bos.status, 'empty'); assert.match(statusText(bos), /çalıştırılamadı: kontrol edilemedi/);
  } finally { for (const f of off) f(); }
  assert.doesNotMatch(statusText(runPrecheck({})), /çalıştırılamadı/);
});

test('ön kontrol penceresi: hata veren madde nedeniyle "kontrol edilemedi", "uygulanmadı" renginde değil', async () => {
  const { body } = installDom(), doc = new CadDocument(), H = makeHost(doc, { doc, run() {} }, { project: () => ({ list: [examplePanel()], meta: {} }) });
  setHost(H); await import('../src/ext/precheck.js');
  const off = [registerPrecheckCheck(boom), registerPrecheckCheck(nothing)];
  try {
    const el = h('div'); body.append(el);
    registry.tabs.find((x) => x.key === 'precheck').render(el); registry.actions.precheck();
    const row = (code) => el.querySelectorAll('tr').find((r) => String(r.title).startsWith(code)), st = (r) => r.children[1];
    assert.match(row(boom.code).textContent, /kontrol edilemedi/); assert.match(row(boom.code).textContent, /boom neden/); assert.doesNotMatch(row(boom.code).textContent, /uygulanmadı/);
    assert.match(row(nothing.code).textContent, /uygulanmadı/); assert.notEqual(st(row(boom.code)).attrs.style, st(row(nothing.code)).attrs.style);
  } finally { for (const f of off) f(); }
});

test('ön kontrol: tesisat denetimi hata verirse madde "uygulanmadı" değildir, hesap maddesi de "uygun" olmaz', () => {
  const mk = () => { const ctx = precheckContext({ doc: new CadDocument(), project: { list: [examplePanel()], meta: {} } }); ctx.audit = () => { ctx.auditError = new Error('denetim patladı'); return null; }; return ctx; };
  const res = runPrecheck({ ctx: mk() }), c = check(res, 'PRE.CIR.AUDIT');
  assert.equal(c.status, 'error'); assert.equal(c.error, 'denetim patladı');
  assert.ok(res.items.some((f) => f.code === 'PRE.CALC' && /TESISATDENETIM.*denetim patladı/.test(f.message)));
  assert.notEqual(check(res, 'PRE.CALC').status, 'pass');
});

const SRC = { Sr: 400, uk: 4, U: 400 };
const board = (P) => ({ ...examplePanel(), name: 'P1', parent: '', circuits: [{ no: 1, desc: 'Isıtıcı', kind: 'priz', phase: '3F', P, cos: 1, L: 20, S: 16, In: 40, cable: '' }] });
const withLoad = (fn, run) => { const off = setPanelLoad(fn); try { return run(); } finally { off(); } };

test('PANO: tek kaynaklı ağda yük akışı çözülemezse not yazılır, sonuç değişmez', () => {
  const list = [board(5)], calc = () => computeProject(list, SRC).get('P1');
  const line = (l, s, r) => panelLineLoad(l, s, null, { panelRes: r });
  const saglam = withLoad(line, calc); assert.equal(loadFlowNote(saglam, fill), '', 'yakınsayan akışta not yok');
  const st0 = panelStatus(list[0], saglam).status;
  // gerçek yük akışı: 50 km'lik hatta 5 kW yakınsamaz
  const uzun = [board(5)]; uzun[0].circuits[0].L = 50000;
  const kotu = withLoad(line, () => computeProject(uzun, SRC).get('P1'));
  assert.match(loadFlowNote(kotu, fill), /kontrol edilemedi, sonuca dahil değil: yük akışı yakınsamadı$/);
  for (const [k, re] of [['conv', /yakınsamadı/], ['calc', /hesaplanamadı/], ['src', /enerjili kaynak yok/]]) {
    const fail = () => Object.assign(new Map(), { ib: Object.assign(new Map(), { fail: [{ k, mode: '' }] }) });
    const r = withLoad(fail, calc);
    assert.match(loadFlowNote(r, fill), re); assert.equal(panelStatus(list[0], r).status, st0, 'sonuç değişmez');
    assert.equal(panelLevelIssues(list[0], r, String, id).filter((q) => q.code === 'PNL.LFUNK').length, 1);
    assert.match(withLoad(fail, () => panelCsv(list[0], list, SRC)), re, 'dışa aktarım');
  }
  assert.equal(loadFlowNote(withLoad(() => null, calc), fill), '', 'yük akışı kancası yoksa not da yok');
});

test('PANO: modlardan biri çözülemezse not mod adını yazar; ana şalterde zaten bildirilen "çözülemedi" yinelenmez', () => {
  const list = [board(5)], map = (unk) => Object.assign(new Map(unk ? [['P1', { I: 0, mode: '', unk: [{ k: 'calc', list: ['Şebeke'] }] }]] : []), { ib: Object.assign(new Map([['B:P1/1', 7]]), { fail: [{ k: 'conv', mode: 'Şebeke' }, { k: 'src', mode: 'Ada' }] }) });
  const r = withLoad(() => map(false), () => computeProject(list, SRC).get('P1'));
  assert.match(loadFlowNote(r, fill), /yakınsamadı \(Şebeke\)$/, 'başka modda akım varsa kaynaksız mod yazılmaz');
  assert.equal(loadFlowNote(withLoad(() => map(true), () => computeProject(list, SRC).get('P1')), fill), '');
});
