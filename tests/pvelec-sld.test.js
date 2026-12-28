// FV tek hat şeması (src/pv/sld.js), FV sembolleri (src/symbols.js) ve lisanssız GES proje dosyası şablonu
// (src/pv/trreport.js, data/pv/tr-checklist.json) — yapısal testler. Örnek veriler kurgusaldır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import { analyzePvElec } from '../src/pv/elecdesign.js';
import { buildPvSld, SLD_BLOCKS, SLD_LAYERS } from '../src/pv/sld.js';
import { trReportModel, trReportPdf, checklistStatus, refText, TR_CHECKLIST, DISCLAIMER, META_FIELDS } from '../src/pv/trreport.js';
import { PV_SYMBOLS, SYMBOLS, SYMBOL_LAYERS, ensureSymbolBlock } from '../src/symbols.js';
import { blockSignatures } from '../src/count.js';
import { CadDocument } from '../src/document.js';
import { PVE_CODES } from '../src/rules/pv-protection.js';
import { PV_CODES } from '../src/rules/pv-strings.js';

const design = (cfg = {}) => ({ id: 'fv-1', name: 'Çatı A', module: MOD, inverter: { ...INV, inputsPerMppt: 2 }, site: SITE, config: { ns: 18, np: 3, nInv: 2, ...cfg } });
const res = (cfg = {}, el = {}) => analyzePvElec(design(cfg), { main: { L: 40 }, ...el }, { sit: { lps: false } });
const texts = (out) => out.ents.filter((e) => e.type === 'TEXT').map((e) => e.text);
const close = (a, b) => Math.abs(a - b) < 1e-9;

test('FV sembolleri: sembol paletinde, tekil adlar, "fv" katmanı, patlatılmış örnekte aranabilir (doğru parçası var)', () => {
  const names = PV_SYMBOLS.map((s) => s.name);
  assert.deepEqual(names, ['VC_FV_STRING', 'VC_FV_BIRLESTIRICI', 'VC_FV_EVIRICI', 'VC_FV_DC_AYIRICI', 'VC_SAYAC_CIFT', 'VC_SEBEKE']);
  for (const s of PV_SYMBOLS) { assert.ok(SYMBOLS.includes(s)); assert.equal(s.cat, 'fv'); }
  assert.equal(new Set(SYMBOLS.map((s) => s.name)).size, SYMBOLS.length);
  assert.equal(SYMBOL_LAYERS.fv, 'E-FV');
  const doc = new CadDocument();
  for (const s of PV_SYMBOLS) { const b = ensureSymbolBlock(doc, s.name); assert.ok(blockSignatures(b).length > 0, s.name); }
  // şemanın kullandığı tüm bloklar yerleşik sembol
  for (const n of Object.values(SLD_BLOCKS)) assert.ok(SYMBOLS.some((s) => s.name === n), n);
});

test('tek hat: DC (string → gPV → kutu → SPD → ayırıcı → evirici) ve AC (kesici → bara → sayaç → trafo → şebeke) sembol sayıları', () => {
  const r = res({}, { ac: { connection: 'OG', trafo_kVA: 250 } });
  const out = buildPvSld(r, { s: 10 });
  const n = out.counts.byBlock;
  // 2 evirici × 2 MPPT
  assert.equal(n.VC_FV_STRING, 4); assert.equal(n.VC_SIGORTA, 4); assert.equal(n.VC_FV_BIRLESTIRICI, 4); assert.equal(n.VC_FV_DC_AYIRICI, 4);
  assert.equal(n.VC_FV_EVIRICI, 2);
  assert.equal(n.VC_MCB, 3); // 2 evirici çıkışı + ana kesici
  assert.equal(n.VC_SAYAC_CIFT, 1); assert.equal(n.VC_TRAFO, 1); assert.equal(n.VC_SEBEKE, 1);
  assert.equal(n.VC_PARAFUDR, 4 + 2 + 1); // DC (MPPT başına) + evirici AC (10 m kuralı: 20 m) + ana pano
  assert.deepEqual([...out.blocks].sort(), Object.keys(n).sort());
  for (const e of out.ents) assert.ok(Object.values(SLD_LAYERS).includes(e.layer), e.layer);
  // AG bağlantıda trafo yok
  const ag = buildPvSld(res(), { s: 10 });
  assert.equal(ag.counts.byBlock.VC_TRAFO, undefined);
  assert.ok(texts(ag).some((t) => /bağlantı noktası \(AG\)/.test(t)));
});

test('tek hat: kablo tipleri / kesitleri ve koruma cihazları GESDC sonucundan yazılır', () => {
  const r = res();
  const out = buildPvSld(r, { s: 10 });
  const T = texts(out);
  const g = r.groups[0];
  assert.ok(T.includes(`H1Z2Z2-K 1×${String(g.strCable.S).replace('.', ',')} mm², 30 m`), 'string kablosu');
  assert.ok(T.some((t) => t.startsWith(`H1Z2Z2-K 1×${String(g.mainCable.S).replace('.', ',')} mm², 40 m`)), 'ana DC kablosu');
  assert.ok(T.includes('gPV 16 A × 2 kutup'));
  assert.ok(T.includes('3 × string (18 × 400 Wp)'));
  assert.ok(T.some((t) => /^DC SPD Tip 2/.test(t)));
  assert.ok(T.some((t) => t.startsWith('Ue ≥ 987 V')));
  assert.ok(T.some((t) => t.startsWith(r.ac.label)));
  assert.ok(T.includes(`${r.ac.In} A 4P`));
  assert.ok(T.some((t) => t.startsWith(`Ana kesici ${r.ac.mainIn} A`)));
  assert.ok(T.some((t) => /^FV TEK HAT ŞEMASI — Çatı A/.test(t)));
  assert.ok(T.some((t) => /doğrulanmalıdır/.test(t)));
});

test('tek hat: bağlantılar — her string altından ve her evirici üstüne bir hat ucu değer; köken ve ölçek uygulanır', () => {
  const s = 5, O = [100, 200];
  const out = buildPvSld(res(), { s, origin: O });
  const L = out.ents.filter((e) => e.type === 'LINE');
  const hasEnd = (x, y) => L.some((l) => (close(l.startPoint.x, x) && close(l.startPoint.y, y)) || (close(l.endPoint.x, x) && close(l.endPoint.y, y)));
  // MPPT kolu: ayırıcının altından gövdenin (kapalı çerçeve) üst kenarına inen, başka hatta değmeyen tek hat
  const box = out.ents.filter((e) => e.type === 'LWPOLYLINE');
  const portOf = (x, y) => { const l = L.find((q) => close(q.startPoint.x, x) && close(q.startPoint.y, y)), p = l?.endPoint; return p && close(p.x, x) && box.some((b) => close(b.vertices[0].y, p.y) && b.vertices[0].x < x && b.vertices[1].x > x) && L.filter((q) => [q.startPoint, q.endPoint].some((r) => close(r.x, p.x) && close(r.y, p.y))).length === 1; };
  for (const e of out.ents.filter((x) => x.type === 'INSERT')) {
    assert.equal(e.xScale, s);
    const { x, y } = e.insertionPoint;
    if (e.name === 'VC_FV_STRING') assert.ok(hasEnd(x, y - 0.5 * s), 'string alt ucu');
    if (e.name === 'VC_SAYAC_CIFT' || e.name === 'VC_SEBEKE') assert.ok(hasEnd(x, y + 0.5 * s), `${e.name} üst ucu`);
    if (e.name === 'VC_FV_DC_AYIRICI') assert.ok(portOf(x, y - 0.5 * s), 'her MPPT kolu evirici gövdesinde kendi girişinde biter');
    if (e.name === 'VC_FV_EVIRICI') assert.ok(hasEnd(x, y - 0.5 * s), 'evirici alt ucu');
  }
  assert.ok(out.bbox.x0 >= O[0] - 3 * s && out.bbox.y1 <= O[1] + 4 * s);
  // belgeye eklenebilir
  const doc = new CadDocument();
  for (const b of out.blocks) ensureSymbolBlock(doc, b);
  const ids = doc.addEntities('FV', out.ents);
  assert.equal(ids.length, out.ents.length);
});

test('tek hat: çok evirici tek blokla "× n (özdeş)", kutusuz düzen, hesapsız tasarımda hata', () => {
  const r = analyzePvElec(design({ nInv: 6, np: 2 }), {}, { sit: { lps: false } });
  const out = buildPvSld(r, { s: 10, maxInv: 4 });
  assert.equal(out.counts.byBlock.VC_FV_EVIRICI, 1);
  assert.ok(texts(out).includes('Evirici × 6 (özdeş)'));
  assert.equal(out.counts.byBlock.VC_FV_BIRLESTIRICI, undefined);
  assert.equal(out.counts.byBlock.VC_SIGORTA, undefined);
  assert.throws(() => buildPvSld({ groups: [] }), /hesaplanmış/);
});

test('kontrol listesi verisi: kendi sözlerimizle, yalnız dayanak atfı, tümü "kullanıcı doğrulamalı", kodlar tanımlı', () => {
  const raw = JSON.parse(fs.readFileSync('data/pv/tr-checklist.json', 'utf8'));
  assert.equal(raw, raw);
  assert.match(raw.notice, /KULLANICI DOĞRULAMALI/);
  const ids = raw.items.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const it of raw.items) {
    assert.equal(it.durum, 'kullanıcı doğrulamalı', it.id);
    assert.equal(it.dogrulama_tarihi, null);
    assert.ok(raw.sections[it.bolum], it.id);
    assert.ok(it.dayanak.length > 0, it.id);
    for (const d of it.dayanak) assert.ok(raw.sources[d.kaynak], `${it.id} ${d.kaynak}`);
    for (const c of it.kontrol) assert.ok(PVE_CODES[c] || PV_CODES[c], `${it.id} ${c}`);
    assert.ok(it.metin.length < 260, 'kısa, kendi sözlerimizle madde');
  }
  for (const s of Object.values(raw.sources)) assert.equal(s.dogrulandi, false);
  assert.match(refText({ kaynak: 'LUY', madde: null }), /12\.05\.2019 \/ 30772.*madde no\. doğrulanmalı/);
  assert.match(refText({ kaynak: 'LUY', madde: '7' }), /md\. 7$/);
});

test('kontrol listesi durumu: hesap denetimlerinden (hata / uyarı / denetlenmedi / uygun) ya da kullanıcı işaretinden', () => {
  const it = { id: 'X', kontrol: ['PVE.STR.IZ', 'PVE.STR.VD'] };
  assert.equal(checklistStatus(it, [{ code: 'PVE.STR.IZ', ok: true }, { code: 'PVE.STR.VD', ok: false, severity: 'warning' }]).status, 'warning');
  assert.equal(checklistStatus(it, [{ code: 'PVE.STR.IZ', ok: false, severity: 'error' }]).status, 'error');
  assert.equal(checklistStatus(it, [{ code: 'PVE.STR.IZ', ok: null, severity: 'unchecked' }]).status, 'unchecked');
  assert.equal(checklistStatus(it, [{ code: 'PVE.STR.IZ', ok: true }]).status, 'ok');
  const m = { id: 'G1', kontrol: [] };
  assert.equal(checklistStatus(m, []).status, 'manual');
  assert.equal(checklistStatus(m, [], { G1: { done: true, note: 'yazı 12' } }).status, 'done');
});

test('proje dosyası modeli: bölümler, künye, tablolar, kontrol listesi ve sorumluluk notu', () => {
  const r = res();
  const m = trReportModel({ res: r, meta: { proje: 'Örnek GES', muellif: 'Kurgusal Müellif' }, checklist: { G1: { done: true } } });
  assert.deepEqual(m.sections.map((s) => s.id), ['genel', 'modul', 'evirici', 'string', 'dckablo', 'ackablo', 'koruma', 'topraklama', 'sld', 'kontrol', 'kabul']);
  assert.equal(m.meta.length, META_FIELDS.length);
  assert.deepEqual(m.meta[0], ['Proje adı', 'Örnek GES']);
  assert.equal(m.title, 'Örnek GES — Lisanssız GES proje dosyası');
  assert.equal(m.checklist.length, TR_CHECKLIST.items.length);
  assert.equal(m.checklist.find((x) => x.id === 'G1').status, 'done');
  assert.equal(m.checklist.find((x) => x.id === 'D3').status, 'ok');
  const dc = m.sections.find((s) => s.id === 'dckablo').blocks.find((b) => b.t === 'table');
  assert.equal(dc.rows.length, 4); // 2 MPPT × (string + ana DC)
  assert.ok(dc.rows[0][1].startsWith('H1Z2Z2-K'));
  const kabul = m.sections.find((s) => s.id === 'kabul').blocks;
  assert.equal(kabul[kabul.length - 1].text, DISCLAIMER);
  assert.match(DISCLAIMER, /resmî başvuru formu, mevzuat yorumu ya da onaylı hesap değildir/);
  // UYGUN OLMAYAN hesap uyarısı (PV.ISC: 3 × 12,81 A > 32 A)
  assert.ok(m.warnings.some((w) => /UYGUN OLMAYAN|uygun olmayan/.test(w)));
  assert.throws(() => trReportModel({ res: { errors: ['x'] } }), /hesaplanmış/);
});

test('proje dosyası PDF: geçerli PDF baytları, yer imleri', async () => {
  const m = trReportModel({ res: res(), meta: { proje: 'Örnek GES' } });
  const bytes = await trReportPdf(m, { author: 'Kurgusal', date: '01.12.2026' });
  assert.ok(bytes instanceof Uint8Array && bytes.length > 5000);
  assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');
  assert.match(new TextDecoder('latin1').decode(bytes), /\/Outlines/);
});

test('tek hat: her parafudrun toprağı var; evirici SPD toprağı ortak baraya değmez', () => {
  const r = res({}, { ac: { connection: 'AG', spdInv: { type: '2' } } });
  const out = buildPvSld(r, { s: 10 }), n = out.counts.byBlock;
  assert.equal(n.VC_TOPRAKLAMA, n.VC_PARAFUDR);
  const bus = out.ents.find((e) => e.type === 'LINE' && e.startPoint.y === e.endPoint.y && e.startPoint.y < -135 && e.startPoint.y > -150); // ortak AC bara
  const earth = out.ents.filter((e) => e.name === 'VC_TOPRAKLAMA').map((e) => e.insertionPoint.y).filter((y) => y > -150 && y < -100);
  assert.ok(bus && earth.length === 2);
  for (const y of earth) assert.ok(y - 3 > bus.startPoint.y, `${y} ${bus.startPoint.y}`);
});

test('tek hat: yazılar sembollerin üstüne binmez (AC parafudr yazısı kutusunun solunda biter, string yazısı yan diziye değmez)', () => {
  // sembol yarı genişliği / yarı yüksekliği (sembol boyu 1): src/symbols.js çizimleri
  const HALF = { VC_PARAFUDR: [0.12, 0.3], VC_FV_STRING: [0.35, 0.35], VC_FV_EVIRICI: [0.35, 0.35], VC_SAYAC_CIFT: [0.3, 0.3] };
  const W = 0.71; // ölçülen: 31 harflik "Voc,maks 547 V · ISC MAX 17,44 A" 0,16'lık yazıda 3,55 birim → harf başına 0,71 yazı boyu
  const u = 10;
  for (const r of [res(), res({ nInv: 1 }), res({ np: 1, nInv: 1 }), res({}, { ac: { connection: 'OG', trafo_kVA: 250 } })]) {
    const { ents, bbox } = buildPvSld(r, { s: u });
    const T = ents.filter((e) => e.type === 'TEXT').map((e) => {
      const w = e.text.length * e.textHeight * W, x = e.startPoint.x - (e.halign === 2 ? w : 0);
      return { s: e.text, x0: x, x1: x + w, y0: e.startPoint.y, y1: e.startPoint.y + e.textHeight };
    });
    const hit = [];
    for (const e of ents) {
      const q = HALF[e.name];
      if (!q) continue;
      const { x, y } = e.insertionPoint;
      for (const k of T) if (k.x1 > x - q[0] * u && k.x0 < x + q[0] * u && k.y1 > y - q[1] * u && k.y0 < y + q[1] * u) hit.push(`${e.name}: ${k.s}`);
    }
    assert.deepEqual(hit, []);
    const spd = T.filter((k) => /^AC SPD/.test(k.s));
    assert.ok(spd.length); for (const k of spd) assert.ok(k.x0 >= bbox.x0 - k.s.length * 0.16 * u * 0.12, 'sınır kutusu yazıyı kapsar');
  }
});
