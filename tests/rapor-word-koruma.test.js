// Word hesap raporu ile PDF aynı sonucu vermelidir: koruma koordinasyonu ve TCC bölümleri (grafik dahil) Word'de de
// eksiksizdir; yarım kalan ya da hesaplanamayan bölüm varken sonuç "tüm koşullar sağlanmaktadır" diyemez.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { DOMParser } from '@xmldom/xmldom';
import { registry, setHost } from '../src/ext-api.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { DocxDoc } from '../src/docx.js';
import { electricalReport } from '../src/elreport.js';
import { exampleState, chartModel, drawChartPdf } from '../src/mvprot.js';
import { exampleStudy } from '../src/tcc/study.js';
import { issueFindings } from '../src/rules/report.js';
import { sectionErrors } from '../src/rules/calcfind.js';

const OK_TEXT = /koşulları sağlanmaktadır/;
/** Raporu üretir ve akışa yazılan paragraf / tablo / başlık metinlerini sırayla toplar (iki belge türü için aynı yöntem) */
async function report(Base) {
  const log = [];
  class Doc extends Base {
    para(s, ...a) { log.push(String(s)); return super.para(s, ...a); }
    heading(s, ...a) { log.push(String(s)); return super.heading(s, ...a); }
    table(c, r, ...a) { for (const x of r) log.push((Array.isArray(x) ? x : x.cells).join(' | ')); return super.table(c, r, ...a); }
  }
  const bytes = await electricalReport([], { project: 'P', date: '2026-11-27' }, {}, { Doc });
  const i = log.findIndex((s) => /^4\. Sonuç/.test(s));
  assert.ok(i > 0);
  return { bytes, log, result: log.slice(i + 1), bad: log.slice(i + 1).filter((s) => s.startsWith('• ')) };
}
/** Yalnız verilen rapor bölümleriyle çalıştırır */
async function withSections(fns, ext, run) {
  const save = registry.reportSections.splice(0);
  registry.reportSections.push(...fns);
  setHost({ project: () => ({ list: [], source: {}, ext }) });
  try { return await run(); } finally { registry.reportSections.splice(0, registry.reportSections.length, ...save); setHost(null); }
}
const wordXml = (bytes) => { const z = unzipSync(bytes); new DOMParser({ onError: (l, m) => { throw new Error(m); } }).parseFromString(strFromU8(z['word/document.xml']), 'text/xml'); return z; };

await import('../src/ext/mvprot.js');
const mvSection = registry.reportSections.at(-1);
await import('../src/ext/tccview.js');
const tccSection = registry.reportSections.at(-1);

test('koruma koordinasyonu: Word raporu PDF ile aynı bölümü ve aynı uygunsuzlukları yazar', async () => {
  const st = { ...exampleState(), report: true };
  st.devices[0].ph.I2.Is = 30; // OG I>> ani mıknatıslanma akımının altında
  await withSections([mvSection], { mvprot: st }, async () => {
    const pdf = await report(PdfDoc), word = await report(DocxDoc);
    assert.equal(pdf.bad.length, 3);
    assert.deepEqual(word.log, pdf.log);
    assert.ok(!word.log.some((s) => /Bölüm oluşturulamadı/.test(s)));
    assert.ok(!word.result.some((s) => OK_TEXT.test(s)));
    const z = wordXml(word.bytes);
    assert.ok(Object.keys(z).some((n) => /^word\/media\/.*\.emf$/.test(n) && z[n].length > 5000), 'grafik vektörel resim olarak girer');
  });
});

test('TCC: Word raporu PDF ile aynı bölümü ve aynı uygunsuzlukları yazar', async () => {
  const st = { ...exampleStudy(), report: true };
  await withSections([tccSection], { tcc: st }, async () => {
    const pdf = await report(PdfDoc), word = await report(DocxDoc);
    assert.ok(pdf.log.some((s) => /Zaman–akım eğrileri ve seçicilik/.test(s)));
    assert.deepEqual(word.log, pdf.log);
    assert.ok(!word.log.some((s) => /Bölüm oluşturulamadı/.test(s)));
    wordXml(word.bytes);
  });
});

test('grafik: PDF ve Word aynı çizgileri alır; kesik desen punto cinsinden kalır', () => {
  const m = chartModel(exampleState());
  const paths = (Base) => { const out = []; class Doc extends Base { path(p, o) { out.push([p.length, o.w, o.stroke, o.dash?.map((v) => +v.toFixed(4))]); return super.path(p, o); } } drawChartPdf(new Doc({}), m); return out; };
  const a = paths(PdfDoc);
  assert.ok(a.length > 20);
  assert.deepEqual(paths(DocxDoc), a);
  const D = new PdfDoc({}); drawChartPdf(D, m);
  assert.ok(D.ops.some((o) => typeof o === 'string' && o.includes('[1.5 1] 0 d')));
  assert.ok(D.ops.some((o) => typeof o === 'string' && / 1 j /.test(o)));
});

test('hata veren bölüm: ileti yerinde yazılır, sonuç listesine de girer; rapor uygunluk iddia edemez', async () => {
  for (const Base of [PdfDoc, DocxDoc]) {
    await withSections([(D, ctx) => { D.heading('Deneme', 2); ctx.issues.push('Önceki uygunsuzluk'); throw new Error('beklenmeyen'); }], {}, async () => {
      const r = await report(Base);
      assert.ok(r.log.includes('Bölüm oluşturulamadı: beklenmeyen'));
      assert.deepEqual(r.bad, ['• Önceki uygunsuzluk', '• Bölüm oluşturulamadı: beklenmeyen — bu bölümün denetimi sonuca katılmadı']);
      assert.ok(!r.result.some((s) => OK_TEXT.test(s)));
    });
    await withSections([() => { throw null; }], {}, async () => assert.equal((await report(Base)).bad.length, 1)); // eslint-disable-line no-throw-literal
    await withSections([() => {}], {}, async () => assert.ok((await report(Base)).result.some((s) => OK_TEXT.test(s)))); // hatasız rapor değişmez
  }
});

test('hesaplanamayan çalışma (hatayı kendi yakalayan bölümler) sonuç listesine girer', async () => {
  const boom = () => { throw new Error('bozuk veri'); };
  const list = { [Symbol.iterator]: boom, map: boom, filter: boom, find: boom, get length() { return boom(); } };
  const bad = { valueOf: boom, toString: boom }; // sayıya çevrilemeyen girdi
  const dc = { usedSc: true, usedBatt: true, sc: { UnDC_V: bad, sources: [] }, batt: { T_C: bad } };
  const want = { loadflow: 1, harmflow: 1, motorstart: 1, unbal: 1, gridconn: 1, motordyn: 1, dcsys: 2 }; // dcsys: kısa devre + akü
  for (const [mod, n] of Object.entries(want)) {
    const at = registry.reportSections.length;
    await import(`../src/ext/${mod}.js`);
    const secs = registry.reportSections.slice(at);
    assert.ok(secs.length >= 1, mod);
    const issues = [], findings = [], paras = [];
    const D = { para: (s) => paras.push(s), heading() {}, table() {}, kv() {} };
    setHost({ project: () => ({ list: [], source: {}, ext: new Proxy({}, { get: () => (mod === 'dcsys' ? dc : { report: true }) }) }) });
    try { for (const sec of secs) sec(D, { list, src: {}, issues, findings }); } finally { setHost(null); }
    const failed = paras.filter((s) => /(hesaplanamadı|yapılamadı): bozuk veri/.test(s));
    assert.equal(failed.length, n, `${mod}: ${JSON.stringify(paras)}`);
    assert.deepEqual(issues, failed.map((s) => `${s} — bu bölümün denetimi sonuca katılmadı`), mod);
    assert.ok(issueFindings(issues, findings).every((f) => f.code === 'RPT.SECTION' && f.severity === 'unchecked'));
  }
});

test('PLC bölümü hatayı yutmaz: electricalReport sonuç listesine ekler', async () => {
  const at = registry.reportSections.length;
  await import('../src/ext/plc.js');
  const sec = registry.reportSections.slice(at).at(-1);
  const model = { stations: [{ uid: 's' }], cards: [{ station: 's', kind: 'YOK' }], signals: [] };
  await withSections([(D, ctx) => sec(D, { ...ctx, model })], {}, async () => {
    const r = await report(PdfDoc);
    assert.equal(r.bad.length, 1, JSON.stringify(r.log));
    assert.match(r.bad[0], /Bölüm oluşturulamadı/);
  });
});

/** Tek bölümü kendi proje verisiyle raporlar */
async function sectionReport(mod, ext, Base = PdfDoc) {
  const at = registry.reportSections.length;
  await import(`../src/ext/${mod}.js?tek`);
  const secs = registry.reportSections.slice(at);
  return withSections(secs, ext, () => report(Base));
}

test('hata fırlatmadan sonuç vermeyen ya da sınırı aşan çalışma da sonuca girer', async () => {
  // geçersiz röle verisi: kademe ve trafo değerlendirilemez
  const st = { ...exampleState(), report: true };
  st.devices[0].U = '';
  await withSections([mvSection], { mvprot: st }, async () => {
    for (const Base of [PdfDoc, DocxDoc]) {
      const r = await report(Base);
      assert.ok(r.bad.some((s) => /Koruma koordinasyonu: .*gerilim \(kV\) girilmedi/.test(s)), JSON.stringify(r.result));
      assert.ok(!r.result.some((s) => OK_TEXT.test(s)));
    }
  });
  // DC kısa devre akımı kesme kapasitesinin üstünde; akü görev çevrimi boş
  const dc = await sectionReport('dcsys', { dcsys: { usedSc: true, usedBatt: true, batt: { periods: [] }, sc: { UnDC_V: 110, Icu_kA: 0.1, sources: [{ kind: 'battery', name: 'A' }] } } });
  assert.ok(dc.bad.some((s) => /^• DC kısa devre: .*kesme kapasitesi/.test(s)), JSON.stringify(dc.result));
  assert.ok(dc.bad.some((s) => /Akü boyutlandırma yapılamadı/.test(s)), JSON.stringify(dc.result));
  assert.ok(!dc.result.some((s) => OK_TEXT.test(s)));
  // trafo üç kat yüklü: IEC 60076-7 sınırı aşılır; geçersiz ısıl parametre: hesap yapılamaz
  await import('../src/ext/thermeq.js');
  const thermeq = registry.reportSections.at(-1);
  const tx = (o) => withSections([thermeq], { thermeq: { report: true, tx: { useSource: false, ...o } } }, () => report(PdfDoc));
  const over = await tx({ input: { profile: Array(24).fill(3), params: { R: 6 } } });
  assert.ok(over.bad.some((s) => /IEC 60076-7: Yük akımı \(p\.u\.\): 3 > /.test(s)), JSON.stringify(over.result));
  assert.ok((await tx({ Sr: 1000 })).bad.some((s) => /IEC 60076-7: .*sonuca katılmadı/.test(s)));
  assert.equal((await tx({})).bad.length, 0); // yalnız kablo etüdü: boş trafo formu uygunsuzluk sayılmaz
});

test('sectionErrors yalnız "error" bulgularını ekler; uyarı ve bilgi sonuca girmez', () => {
  const issues = [], findings = [];
  sectionErrors({ issues, findings }, 'Yük akışı', [{ severity: 'warn', text: 'a' }, { severity: 'error', text: 'yakınsamadı' }, { severity: 'info', text: 'b' }]);
  assert.deepEqual(issues, ['Yük akışı: yakınsamadı']);
  assert.equal(issueFindings(issues, findings)[0].code, 'RPT.CALC');
  sectionErrors({ issues, findings }, 'x', undefined);
  assert.equal(issues.length, 1);
});

test('yakınsamayan yük akışı ve kaynaksız ağ raporda uygunluk iddiasına yol açmaz', async () => {
  const list = [{ name: 'TP-1', parent: '', circuits: [{ no: 1, desc: 'Yük', kind: 'priz', P: 5000000, cos: 0.8, L: 5000, S: 1.5, phase: 'L1' }] }];
  const issues = [], findings = [], paras = [];
  const at = registry.reportSections.length;
  await import('../src/ext/loadflow.js?yakinsama');
  const sec = registry.reportSections.slice(at).at(-1);
  setHost({ project: () => ({ list, source: {}, ext: { loadflow: { report: true } } }) });
  try { sec({ para: (s) => paras.push(s), heading() {}, table() {}, kv() {} }, { list, src: {}, issues, findings }); } finally { setHost(null); }
  const errs = paras.filter((s) => s.startsWith('Hata: '));
  assert.ok(errs.length >= 1, JSON.stringify(paras));
  // sonuç listesi yalnız hataları alıyordu: boyu girilmemiş besleme (kontrol edilemedi) bölümde yazılıp sonuçta kayboluyordu (gemini-yeni-2, 15. bulgunun kardeşi)
  assert.deepEqual(findings.filter((f) => f.severity === 'error').map((f) => f.message), errs.map((s) => s.replace('Hata: ', 'Yük akışı: ')));
  assert.deepEqual(findings.filter((f) => f.severity !== 'error').map((f) => [f.severity, /TP-1 besleme: kablo uzunluğu/.test(f.message)]), [['unchecked', true]]);
  assert.equal(issues.length, findings.length);
});

test('hesap raporu penceresi: PDF düğmesi PDF, Word düğmesi Word üretir; çizdirme penceresinde Word düğmesi yok', () => {
  const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const dlg = src.slice(src.indexOf('app.reportDialog = '));
  const body = dlg.slice(0, dlg.indexOf('\n});'));
  assert.match(body, /onclick: \(\) => go\(false\) \}, t\('PDF oluştur'\)/); // onclick: go olsaydı olay nesnesi word = true sayılırdı
  assert.match(body, /onclick: \(\) => go\(true\) \}, t\('Word oluştur'\)/);
  assert.equal(src.split("t('Word oluştur')").length, 2);
});
