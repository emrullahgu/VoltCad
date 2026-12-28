// Çapraz kontrol: programın gerçek işlevleriyle üretilen rastgele projeler (sembol, linye, cetvel, tek hat, kolon şeması) DXF'e yazılır,
// VoltCAD verisi olmayan yabancı çizim olarak yeniden okunur; tek yerde tek değer değiştirilir ve yalnız o çelişkinin bulunduğu ölçülür.
// Değişiklik yerleri okuyucunun çıktısından DEĞİL, üretimin bilinen düzeninden (blok, sütun, sıra) bulunur.
// Uzun ölçüm: CAPRAZ_TOHUM=100 CAPRAZ_PROJE=20 CAPRAZ_DOKUM=1 node --test tests/rc10-capraz-rastgele.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { crossCheck } from '../src/crosscheck/index.js';
import { newPanel, panelEntities, riserEntities } from '../src/panel.js';
import { loadItems, autoCircuitChanges, applyCircuitKinds } from '../src/autocircuit.js';
import { syncPanel, tagPanel } from '../src/electrical.js';
import { newItemId } from '../src/document.js';
import { sampleDoc, symbol, text, put, boundsOf } from '../src/samples/common.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { createEnv, openDocument } from './roundtrip/harness.js';

const SEED = +process.env.CAPRAZ_TOHUM || 1, PROJECTS = +process.env.CAPRAZ_PROJE || 10, DUMP = !!process.env.CAPRAZ_DOKUM;

function rng(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const tools = (r) => { const pick = (a) => a[Math.floor(r() * a.length)], int = (a, b) => a + Math.floor(r() * (b - a + 1)); return { r, pick, int }; };

// ------------------------------------------------------------------ proje üretimi (gerçek işlevler)

const NAMES = [['ADP', 'DP-1', 'DP-2', 'DP-3'], ['ADP', 'TP-1', 'TP-2', 'MP-1'], ['AP-1', 'KP-1', 'KP-2', 'KP-3'], ['DP-1', 'TP-1.1', 'TP-1.2', 'TP-12']];
const FEEDS = [['NYY 5x10', 10], ['NYY 5x16', 16], ['N2XH 5x6', 6], ['NYY 4x25', 25], ['YVV 5x10', 10]];

function project(seed, foreignStyle) {
  const { r, pick, int } = tools(rng(seed));
  const doc = sampleDoc('rastgele', 5, [['E-PRIZ', '#ffcc00'], ['E-AYDINLATMA', '#ffff66'], ['E-PANO', '#ff4040'], ['E-LINYE', '#ff7050']]);
  const names = pick(NAMES).slice(0, int(2, 4)), list = [];
  let X = 0;
  for (const [i, name] of names.entries()) {
    const f = pick(FEEDS), pn = { ...newPanel(), name, ks: pick([0.5, 0.6, 0.7, 0.8]), supply: 'trafo', method: 'C', Icn: 10, Ze: i ? '' : 0.2, mainIn: pick([40, 50, 63, 80, 100]), mainRcd: r() < 0.2 ? 300 : null, parent: i ? names[i > 1 && r() < 0.3 ? i - 1 : 0] : '', feeder: { cable: f[0], S: f[1], L: int(8, 60), mat: 'Cu' }, circuits: [] };
    const start = [X, 0], n = int(3, 9);
    const id = put(doc, [symbol(doc, 'VC_TALI_PANO', 'E-PANO', X, 0, 60)])[0];
    tagPanel(doc, doc.items.get(id).e, name);
    put(doc, [text('E-PANO', name, X, 40, 12, 1)]);
    const plan = [];
    for (let k = 0; k < n; k++) { // planda çizili linyeler: priz ya da armatürler
      const light = r() < 0.4, m = int(1, 7), W = light ? pick([18, 36, 40]) : pick([300, 200]), ids = [];
      for (let q = 0; q < m; q++) ids.push(put(doc, [symbol(doc, light ? pick(['VC_SPOT', 'VC_ARMATUR_LINEER']) : pick(['VC_PRIZ_TOPRAKLI', 'VC_PRIZ_CIFT']), light ? 'E-AYDINLATMA' : 'E-PRIZ', X + 150 + q * 140, 150 + k * 160, 40)])[0]);
      const items = loadItems(doc, ids, new Proxy({}, { get: () => W })).items;
      plan.push({ cat: light ? 'aydinlatma' : 'priz', items, ids: items.map((x) => x.id), n: items.length, W: items.reduce((s, x) => s + x.W, 0), over: null, no: String(k + 1) });
    }
    doc.commit('', autoCircuitChanges(doc, plan, { pano: name, start, newId: newItemId, textHeight: 8 }).changes);
    const res = syncPanel(pn, doc, 0.01, { extraPct: 10, vertical: 3, autoPhase: true });
    applyCircuitKinds(pn, plan, res.added);
    for (const c of pn.circuits) c.In = c.kind === 'priz' ? 16 : 10;
    for (let k = 0, m = int(0, 3); k < m; k++) { // yalnız cetvelde olan motor / güç linyeleri ve yedek
      const mo = pick([[2.2, 10, 2.5], [4, 16, 2.5], [5.5, 20, 4], [7.5, 25, 4], [11, 32, 6]]);
      pn.circuits.push({ no: String(n + k + 1), desc: pick(['Pompa', 'Kompresör', 'Klima dış ünite', 'Fırın', 'Vantilatör']), phase: '3F', P: mo[0], cos: 0.85, L: int(8, 45), S: mo[2], cable: `NYY 4x${String(mo[2]).replace('.', ',')}`, In: mo[1], curve: 'C', kind: 'motor', rcd: r() < 0.3, rcdIdn: 30, rcdType: 'A' });
    }
    if (r() < 0.4) pn.circuits.push({ no: String(pn.circuits.length + 1), desc: 'Yedek', phase: 'L1', P: 0, cos: 1, L: 0, S: 2.5, cable: 'NYM 3x2,5', In: 16, curve: 'B', spare: true });
    list.push(pn); X += 1500;
  }
  // belgeler: planın altında, her biri bilinen bir nesne aralığıdır
  const parts = [], u = 5;
  let x = 0;
  const place = (kind, name, ents) => { const i0 = doc.order.length; put(doc, ents); const b = boundsOf(sub(doc, i0)); parts.push({ kind, name, i0, i1: doc.order.length }); x = b[2] + 60 * u; };
  const planEnd = doc.order.length;
  place('riser', '', riserEntities(doc, list, [x, -500], u, null).entities);
  for (const pn of list) place('panel', pn.name, panelEntities(doc, pn, [x, -500], u, list, null).entities);
  if (foreignStyle) disguise(doc);
  return { doc, list, parts, planEnd };
}
/** Aralığın sınırları için küçük belge */
function sub(doc, i0) { const d = sampleDoc('', 5, [...doc.layers].map(([n, l]) => [n, l.color])); d.blocks = doc.blocks; put(d, structuredClone(doc.order.slice(i0).map((id) => doc.items.get(id).e))); d.reindex(); return d; }

/** Başka programın çizimi: VoltCAD blok adı ve öznitelik yok, devre numarası sembolün yanında düz yazı */
const ALIAS = { VC_PRIZ_TOPRAKLI: 'TOPRAKLI PRIZ', VC_PRIZ_CIFT: 'CIFT PRIZ', VC_SPOT: 'LED SPOT', VC_ARMATUR_LINEER: 'LINEER ARMATUR' };
function disguise(doc) {
  const extra = [];
  for (const id of doc.order) {
    const e = doc.items.get(id).e;
    if (e.type !== 'INSERT') continue;
    const a = Object.fromEntries((e.attribs || []).map((q) => [q.tag, typeof q.text === 'object' ? q.text.text : q.text]));
    delete e.attribs;
    if (!ALIAS[e.name]) continue;
    e.name = ALIAS[e.name];
    extra.push(text('E-YAZI', `${a.PANO}/${a.DEVRE}`, e.insertionPoint.x + 22, e.insertionPoint.y + 12, 9));
  }
  for (const [k, v] of Object.entries(ALIAS)) { const b = doc.blocks.get(k); if (b) { doc.blocks.delete(k); doc.blocks.set(v, { ...b, name: v, entities: b.entities.filter((x) => x.type !== 'ATTDEF') }); } }
  doc.addLayer('E-YAZI', '#ffffff');
  put(doc, extra);
}
let env = null;
const strip = (e) => { for (const k of Object.keys(e)) if (k === 'uid' || k === 'xdata' || k.startsWith('_')) delete e[k]; for (const a of e.attribs || []) strip(a); };
async function reopen(doc) {
  for (const id of doc.order) strip(doc.items.get(id).e);
  env ??= await createEnv();
  return openDocument(env, 'x.dxf', new Uint8Array(Buffer.from(writeDxf2004(doc)))).doc;
}

// ------------------------------------------------------------------ tek değerlik değişiklikler

const LADDER = [6, 10, 13, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160], SECT = ['1,5', '2,5', '4', '6', '10', '16', '25', '35'];
const other = (T, list, v) => T.pick(list.filter((x) => x !== v));
const comma = (v) => String(+v.toFixed(2)).replace('.', ','), dot = (s) => +s.replace(',', '.'); // program ondalık virgül yazar

/** Bir projedeki bütün değiştirilebilir yazılar: {kind, id, set(T, eski yazı) → yeni yazı, expect: [[alan…], pano, linye]} */
function targets(P, back) {
  const out = [], ent = (i) => back.items.get(back.order[i]).e;
  const push = (kind, i, set, board, circuit, fields) => out.push({ kind, i, set, board, circuit, fields });
  const section = (T, s) => s.replace(/(\d+x)(\d+(?:[.,]\d+)?)/, (_, a, b) => a + other(T, SECT, b.replace('.', ',')));
  const type = (T, s) => s.replace(/^(NYM|NYY|N2XH|YVV)/, (m) => ({ NYM: 'N2XH', NYY: 'NYM', N2XH: 'NYY', YVV: 'N2XH' })[m]);
  const power = (T, s) => s.replace(/^\d+(?:,\d+)?/, (m) => comma(dot(m) * T.pick([1.1, 1.3, 0.7])));
  const amp = (T, s) => s.replace(/\d+/, (m) => other(T, LADDER, +m));
  for (const q of P.parts) {
    const ix = []; for (let i = q.i0; i < q.i1; i++) if (ent(i).type === 'TEXT') ix.push(i);
    if (q.kind === 'riser') {
      for (let k = 0; k < ix.length; k++) {
        const s = ent(ix[k]).text, pn = P.list.find((p) => p.name === s);
        if (!pn) continue;
        push('kolon: ana şalter', ix[k + 2], (T, v) => v.replace(/3x\d+/, `3x${other(T, LADDER.slice(6), pn.mainIn)}`), s, null, ['main']);
        push('kolon: kurulu güç', ix[k + 1], (T, v) => v.replace(/Pk=[\d,]+/, (m) => `Pk=${comma(dot(m.slice(3)) * 1.1)}`), s, null, ['sum']);
      }
      for (const i of ix) if (/^(NYY|N2XH|YVV) /.test(ent(i).text)) out.push({ kind: 'kolon: besleme kablosu', i, set: section, board: null, circuit: null, fields: ['section'] });
      continue;
    }
    const pn = P.list.find((p) => p.name === q.name), kids = P.list.filter((p) => p.parent === pn.name), rows = [...pn.circuits.map((c) => [String(c.no), null, c]), ...kids.map((k) => [null, k.name, {}])];
    const up = ix.filter((i) => Math.abs(ent(i).rotation - Math.PI / 2) < 0.01), flat = ix.filter((i) => !up.includes(i));
    assert.equal(up.length, rows.length * 5, 'şemada linye başına beş yazı');
    rows.forEach(([no, child, c], r) => {
      const at = up.slice(r * 5, r * 5 + 5);
      push('şema: koruma', at[0], (T, v) => (v.startsWith('MCCB') ? null : amp(T, v)), pn.name, no || child, ['In']);
      push('şema: eğri', at[0], (T, v) => (v.startsWith('MCCB') ? null : v.replace(/^[BCD]/, (m) => other(T, ['B', 'C', 'D'], m))), pn.name, no || child, ['curve']);
      push('şema: kesit', at[1], section, child || pn.name, child ? null : no, ['section']);
      push('şema: kablo tipi', at[1], type, child || pn.name, child ? null : no, ['type']);
      push('şema: uzunluk', at[2], (T, v) => (/L=0? m|L=— m/.test(v) ? null : v.replace(/L=[\d,]+/, (m) => `L=${comma(dot(m.slice(2)) + T.int(1, 20))}`)), child || pn.name, child ? null : no, ['L']);
      if (!c.spare) push('şema: güç', at[3], power, pn.name, no || child, ['P']);
      if (c.phase !== '3F' && c.phase) push('şema: faz', at[3], (T, v) => v.replace(/L[123]$/, (m) => other(T, ['L1', 'L2', 'L3'], m)), pn.name, no, ['phase']);
    });
    // cetvel: başlığın altındaki 12 sütun, satır satır
    const head = flat.findIndex((i, k) => ent(i).text === 'No' && ent(flat[k + 1]).text === 'Açıklama');
    const title = flat[head - 1], xs = Array.from({ length: 12 }, (_, k) => ent(flat[head + k]).startPoint.x), byRow = [];
    for (let k = head + 12, c = 99; k < flat.length && byRow.length <= rows.length; k++) { const x = ent(flat[k]).startPoint.x, col = xs.findIndex((v) => Math.abs(v - x) < 0.5); if (col < 0) break; if (col < c) { if (byRow.length === rows.length) break; byRow.push([]); } (byRow[byRow.length - 1][col] ||= []).push(flat[k]); c = col; }
    assert.equal(byRow.length, rows.length, 'cetvel satırı');
    byRow.forEach((cells, r) => {
      const [no, child, c] = rows[r], one = (k, kind, set, board, circuit, fields) => { if (cells[k]?.length === 1) push(kind, cells[k][0], set, board, circuit, fields); };
      one(6, 'cetvel: koruma', (T, v) => (v.startsWith('MCCB') ? null : amp(T, v)), pn.name, no || child, ['In']);
      one(6, 'cetvel: eğri', (T, v) => (v.startsWith('MCCB') ? null : v.replace(/^[BCD]/, (m) => other(T, ['B', 'C', 'D'], m))), pn.name, no || child, ['curve']);
      one(8, 'cetvel: kesit', section, child || pn.name, child ? null : no, ['section']);
      one(9, 'cetvel: uzunluk', (T, v) => (dot(v) > 0 ? comma(dot(v) + T.int(1, 20)) : null), child || pn.name, child ? null : no, ['L']);
      if (!c.spare) one(3, 'cetvel: güç', power, pn.name, no || child, ['P']);
      if (c.phase !== '3F' && c.phase) one(2, 'cetvel: faz', (T, v) => other(T, ['L1', 'L2', 'L3'], v), pn.name, no, ['phase']);
      one(7, 'cetvel: KAK', (T, v) => (v === '-' ? '30 mA A' : v.startsWith('30 ') ? T.pick(['-', '300 mA A', '30 mA AC']) : '30 mA A'), pn.name, no || child, ['rcd']);
      if (no) one(0, 'cetvel: linye no', () => '37', pn.name, no, ['no', 'circuit']);
      if (no && !c.spare) out.push({ kind: 'cetvel: satır eksik', drop: cells.flat().filter((x) => x != null), board: pn.name, circuit: no, fields: ['circuit'] });
      const n = c.kind === 'priz' ? 'nPriz' : 'nLight';
      if (c._autoDesc && cells[1].length === 1 && !/,/.test(c._autoDesc)) one(1, 'cetvel: adet', (T, v) => (/^\d+ /.test(v) ? v.replace(/^\d+/, (m) => +m + T.int(1, 3)) : null), pn.name, no, [n]);
    });
    push('cetvel: pano adı', title, (T, v) => v.replace(pn.name, 'XP-9'), pn.name, null, ['name']);
    const sum = flat.find((i) => ent(i).text.startsWith('Kurulu güç')), main = flat.find((i) => ent(i).text.startsWith('Talep akımı')), feed = flat.find((i) => ent(i).text.startsWith('Besleme:'));
    push('cetvel: toplam güç', sum, (T, v) => v.replace(/güç: [\d,]+/, (m) => `güç: ${comma(dot(m.slice(5)) * 1.1)}`), pn.name, null, ['sum']);
    push('cetvel: ana şalter', main, (T, v) => v.replace(/3x\d+/, `3x${other(T, LADDER.slice(6), pn.mainIn)}`), pn.name, null, ['main']);
    push('cetvel: besleme kesiti', feed, section, pn.name, null, ['section']);
    if (pn.parent && P.list.length > 2) push('cetvel: üst pano', feed, (T, v) => (v.includes('(üst pano') ? v.replace(/\(üst pano [^)]*\)/, `(üst pano ${other(T, P.list.map((p) => p.name).filter((n) => n !== pn.name), pn.parent)})`) : null), pn.name, null, ['parent']);
    push('şema: ana şalter', flat.find((i) => ent(i).text.startsWith('ANA ŞALTER')), (T, v) => v.replace(/3x\d+/, `3x${other(T, LADDER.slice(6), pn.mainIn)}`), pn.name, null, ['main']);
  }
  // plan: linye etiketi, sembol eksik
  const loads = new Map();
  for (let i = 0; i < P.planEnd; i++) {
    const e = ent(i);
    if (e.type === 'TEXT') { const m = /^(.+)\/(\d+) {2}(\S+ \S+)$/.exec(e.text); if (m) push('plan: etiket kesiti', i, section, m[1], m[2], ['section']); }
    if (e.type === 'INSERT') { const a = P.where.get(i); if (a) { const k = `${a.pano}/${a.devre}`; if (!loads.has(k)) loads.set(k, []); loads.get(k).push(i); } }
  }
  for (const [k, ids] of loads) if (ids.length > 1) { const [b, no] = k.split('/'); out.push({ kind: 'plan: sembol eksik', drop: [ids[0]], board: b, circuit: no, fields: ['nPriz', 'nLight', 'P'] }); }
  return out;
}

const same = (x, m) => x.outcome === 'conflict' && m.fields.includes(x.field) && (!m.board || x.board === m.board) && (m.circuit == null ? x.circuit == null : x.circuit === m.circuit || x.child === m.circuit);

test('rastgele projeler: tutarlı projede çelişki yok, tek değişiklikte yalnız o çelişki', async () => {
  const T = tools(rng(SEED * 7919)), by = new Map(), clean = [], missed = [], extra = [];
  let n = 0, hit = 0, alarms = 0, compared = 0;
  for (let p = 0; p < PROJECTS; p++) {
    const P = project(SEED * 1000 + p, p % 2 === 1);
    P.where = new Map(P.doc.order.map((id, i) => [i, P.doc.items.get(id).e]).filter(([i, e]) => i < P.planEnd && e.type === 'INSERT' && e.name !== 'VC_TALI_PANO').map(([i, e]) => {
      const a = Object.fromEntries((e.attribs || []).map((q) => [q.tag, q.text]));
      return [i, { pano: a.PANO, devre: a.DEVRE }];
    }));
    if (p % 2 === 1) { // özniteliksiz çizimde sembolün devresi yanındaki yazıdan bilinir (üretim sırası aynıdır)
      const tx = P.doc.order.map((id) => P.doc.items.get(id).e).filter((e) => e.layer === 'E-YAZI');
      [...P.where.keys()].forEach((i, k) => { const [pano, devre] = tx[k].text.split('/'); P.where.set(i, { pano, devre }); });
    }
    const back = await reopen(P.doc);
    assert.equal(back.order.length, P.doc.order.length);
    const r0 = crossCheck(back);
    compared += r0.summary.compared;
    clean.push(...r0.conflicts.map((x) => `[${SEED * 1000 + p}] ${x.message}`));
    const all = targets(P, back), kinds = [...new Set(all.map((x) => x.kind))];
    for (const kind of kinds) for (let k = 0; k < 2; k++) {
      const m = T.pick(all.filter((x) => x.kind === kind));
      let undo;
      if (m.drop) { const order = back.order; back.order = order.filter((_, i) => !m.drop.includes(i)); undo = () => { back.order = order; }; }
      else { const e = back.items.get(back.order[m.i]).e, old = e.text, v = m.set(T, old); if (v == null || v === old) continue; e.text = v; m.note = `${old} → ${v}`; undo = () => { e.text = old; }; }
      const r = crossCheck(back);
      undo();
      const base = new Set(r0.conflicts.map((x) => x.message)), fresh = r.conflicts.filter((x) => !base.has(x.message)), ok = fresh.some((x) => same(x, m)), bad = fresh.filter((x) => !same(x, m));
      const q = by.get(kind) || { n: 0, hit: 0, extra: 0 };
      q.n++; n++; if (ok) { q.hit++; hit++; } else missed.push(`[${SEED * 1000 + p}] ${kind} ${m.board}/${m.circuit}: ${m.note || ''}`);
      if (bad.length) { q.extra++; alarms++; extra.push(`[${SEED * 1000 + p}] ${kind} ${m.board}/${m.circuit}: ${m.note || ''} ⇒ ${bad.map((x) => x.message).join(' | ')}`); }
      by.set(kind, q);
    }
  }
  if (DUMP) { console.log(JSON.stringify({ n, hit, alarms, clean: clean.length, compared })); for (const [k, q] of by) console.log(`${k}: ${q.hit}/${q.n}, fazladan ${q.extra}`); console.log(['KAÇAN', ...missed.slice(0, 25), 'FAZLA', ...extra.slice(0, 25), 'TEMİZDE', ...clean.slice(0, 15)].join('\n')); }
  assert.deepEqual(clean, [], 'değiştirilmemiş projede çelişki');
  assert.ok(n >= PROJECTS * 30, `yalnız ${n} değişiklik denendi`);
  assert.ok(hit / n >= 0.97, `bulunan ${hit}/${n}\n${missed.join('\n')}`);
  assert.ok(alarms / n <= 0.02, `fazladan çelişki ${alarms}/${n}\n${extra.join('\n')}`);
});
