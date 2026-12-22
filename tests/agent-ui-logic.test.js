// Ajan paneli (agent-ui): oturum durum makinesi, öneri kartı modeli, maliyet sayacı ve AJAN eklentisinin kaydı.
// Sağlayıcı sahte sağlayıcıdır (src/agent/providers/mock.js); ağ yoktur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadDocument } from '../src/document.js';
import { entityByUid } from '../src/ops.js';
import { createToolRegistry } from '../src/agent/registry.js';
import { createProposalStore, AGENT_JOURNAL_CMD } from '../src/agent/proposals.js';
import { docHash } from '../src/agent/context.js';
import { createMockProvider } from '../src/agent/providers/mock.js';
import { ProviderError } from '../src/agent/providers/common.js';
import {
  nextState, PANEL_STATES, createAgentSession, createCostMeter, normalizePricing, priceFor, costOf, budgetBlock, decisionFeedback, normCurrency,
} from '../src/ui/agent-panel.js';
import { simulateOps, proposalDiff, previewEntities, proposalCard, unionBounds, formatValue, fieldChanges, statusText } from '../src/ui/agent-proposal.js';
import { registerCommitHook, registry, setAgentPrivacy, setAgentProviders, registerSysvar, getSysvar, setSysvar } from '../src/ext-api.js';
import { REVIEW_DENY, classifyCommand } from '../src/review/mode.js';

const line = (x, y, extra = {}) => ({ type: 'LINE', layer: '0', startPoint: { x, y, z: 0 }, endPoint: { x: x + 10, y, z: 0 }, ...extra });
function mkDoc(n = 3) {
  const doc = new CadDocument();
  doc.addLayer('KABLO', '#ff0000');
  doc.addEntities('başlangıç', Array.from({ length: n }, (_, i) => line(i * 20, 0, { layer: i % 2 ? 'KABLO' : '0' })));
  doc.undoStack.length = 0;
  return doc;
}
const uids = (doc) => doc.order.map((id) => doc.items.get(id).e.uid);

function mkTools({ slow = null } = {}) {
  const reg = createToolRegistry();
  reg.register({
    name: 'find_entities', kind: 'read', description: 'Nesne bul',
    input_schema: { type: 'object', properties: { layer: { type: 'string' } }, required: ['layer'] },
    run: async (input, ctx) => ctx.view.query({ layer: input.layer }).map((e) => ({ uid: e.uid, type: e.type })),
  });
  reg.register({
    name: 'propose_line', kind: 'propose', description: 'Çizgi ekleme önerisi',
    input_schema: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] },
    run: async (input) => ({ label: 'Çizgi ekle', rationale: 'deneme', ops: [{ op: 'add', entity: line(input.x, input.y, { layer: 'KABLO' }) }] }),
  });
  reg.register({
    name: 'propose_recolor', kind: 'propose', description: 'Renk önerisi',
    input_schema: { type: 'object', properties: { uid: { type: 'string' } }, required: ['uid'] },
    run: async (input) => ({ label: 'Renk', ops: [{ op: 'mod', uid: input.uid, patch: { colorIndex: 3 } }] }),
  });
  if (slow) {
    reg.register({
      name: 'slow_read', kind: 'read', description: 'Yavaş okuma',
      input_schema: { type: 'object', properties: {} },
      run: (_i, ctx) => new Promise((resolve, reject) => { slow.started?.(); ctx.signal?.addEventListener('abort', () => reject(Object.assign(new Error('iptal'), { name: 'AbortError', code: 'cancelled' })), { once: true }); }),
    });
  }
  return reg;
}
const toolUse = (id, name, input) => ({ type: 'tool_use', id, name, input });
const reply = (content, usage = { input_tokens: 100, output_tokens: 20 }) => ({ content, usage });
const say = (text) => reply([{ type: 'text', text }]);

function mkSession({ replies, doc = mkDoc(), tools = mkTools(), provider = null, ...rest } = {}) {
  const prov = provider || createMockProvider({ replies, streamChunk: 4 });
  const store = createProposalStore();
  const s = createAgentSession({ getProvider: () => prov, tools, proposals: store, getDoc: () => doc, context: (d) => `<cizim_ozeti>${d.items.size}</cizim_ozeti>`, ...rest });
  return { s, store, doc, prov };
}
const lastUserText = (req) => {
  const m = req.messages[req.messages.length - 1];
  return (Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
};

// ---------------------------------------------------------------- durum makinesi
test('durum tablosu: akış → araç → öneri → karar → geri al yolu ve geçersiz geçişler', () => {
  assert.deepEqual(PANEL_STATES, ['idle', 'streaming', 'tool', 'proposal', 'error']);
  let s = 'idle';
  for (const [ev, want, ctx] of [['send', 'streaming'], ['delta', 'streaming'], ['tool', 'tool'], ['tool_done', 'streaming'], ['done_pending', 'proposal'],
    ['decide', 'proposal', { remaining: 1 }], ['decide', 'idle', { remaining: 0 }], ['undo', 'idle']]) {
    s = nextState(s, ev, ctx);
    assert.equal(s, want, ev);
  }
  assert.equal(nextState('idle', 'tool'), null);
  assert.equal(nextState('streaming', 'decide'), null, 'ajan çalışırken karar geçişi yok');
  assert.equal(nextState('tool', 'cancel'), 'idle');
  assert.equal(nextState('streaming', 'error'), 'error');
  assert.equal(nextState('error', 'send'), 'streaming');
  assert.equal(nextState('error', 'dismiss'), 'idle');
});

test('oturum: akış → araç → öneri → uygula → geri al; günlük girdisi cmd=AGENT, tek geri alma adımı', async () => {
  const doc = mkDoc();
  const h0 = docHash(doc);
  const journal = [];
  const off = registerCommitHook(({ doc: d, kind, op }) => { if (d === doc) journal.push({ kind, cmd: op?.hooks?.journal?.cmd ?? null }); });
  try {
    const { s, store, prov } = mkSession({ doc, replies: [reply([{ type: 'text', text: 'Bir çizgi öneriyorum.' }, toolUse('t1', 'propose_line', { x: 100, y: 50 })]), say('Öneri hazır, onayınızı bekliyor.')] });
    const lives = [];
    s.subscribe(() => { if (s.live) lives.push(s.live); });
    const r = await s.send('Kablo katmanına bir çizgi ekle');
    assert.equal(r.ok, true);
    assert.equal(s.status, 'proposal');
    assert.deepEqual(s.trace.slice(0, 5), ['idle', 'streaming', 'tool', 'streaming', 'proposal']);
    assert.ok(lives.length >= 2 && lives.some((x) => x.length < 'Bir çizgi öneriyorum.'.length), 'akış parça parça görünür');
    assert.equal(docHash(doc), h0, 'öneri belgeyi değiştirmez');
    assert.equal(doc.undoStack.length, 0);
    const [p] = s.pending();
    assert.ok(p && p.status === 'pending');
    assert.ok(s.transcript.some((e) => e.kind === 'proposal' && e.id === p.id));
    assert.ok(s.transcript.some((e) => e.kind === 'tool' && e.name === 'propose_line' && e.status === 'ok'));
    assert.equal(prov.calls.length, 2);
    assert.match(lastUserText(prov.calls[0]), /<cizim_ozeti>/);

    const a = s.apply(p.id);
    assert.equal(a.ok, true);
    assert.equal(store.get(p.id).status, 'applied');
    assert.equal(doc.undoStack.length, 1, 'tam bir geri alma adımı');
    assert.ok(journal.some((j) => j.kind === 'commit' && j.cmd === AGENT_JOURNAL_CMD), 'günlükte cmd=AGENT');
    assert.equal(s.status, 'idle');
    assert.ok(entityByUid(doc, p.highlight.added[0]));

    assert.equal(s.canUndo(p.id), true);
    const u = s.undo(p.id);
    assert.equal(u.ok, true);
    assert.equal(docHash(doc), h0, 'geri alınca belge başlangıç hâlinde');
    assert.equal(store.get(p.id).undone, true);
    assert.equal(s.canUndo(p.id), false);
    assert.ok(s.trace.includes('idle'));
    assert.match(decisionFeedback(store.get(p.id)), /geri aldı/);
  } finally { off(); }
});

test('geri al yalnız önerinin adımı en üstteyken: sonrasında başka değişiklik varsa reddedilir', async () => {
  const { s, doc } = mkSession({ replies: [reply([toolUse('t1', 'propose_line', { x: 0, y: 99 })]), say('tamam')] });
  await s.send('ekle');
  const [p] = s.pending();
  assert.equal(s.apply(p.id).ok, true);
  doc.addEntities('kullanıcı', [line(500, 500)]);
  assert.equal(s.canUndo(p.id), false);
  const u = s.undo(p.id);
  assert.equal(u.ok, false);
  assert.equal(doc.undoStack.length, 2, 'kullanıcının adımı geri alınmadı');
});

test('reddedilen öneri sonraki iletide gerekçesiyle modele döner; bağlam değişmedikçe yeniden gönderilmez', async () => {
  const { s, store, prov, doc } = mkSession({ replies: [reply([toolUse('t1', 'propose_line', { x: 1, y: 2 })]), say('öneri hazır'), say('anlaşıldı')] });
  await s.send('çizgi ekle');
  const [p] = s.pending();
  const h0 = docHash(doc);
  const rj = s.reject(p.id, 'Yanlış katman, AYDINLATMA olmalı');
  assert.equal(rj.ok, true);
  assert.equal(store.get(p.id).status, 'rejected');
  assert.equal(docHash(doc), h0, 'ret belgeyi değiştirmez');
  assert.equal(s.status, 'idle');
  assert.equal(s.pendingFeedback.length, 1);
  await s.send('peki');
  const txt = lastUserText(prov.calls[2]);
  assert.match(txt, /reddetti/);
  assert.match(txt, /Yanlış katman, AYDINLATMA olmalı/);
  assert.doesNotMatch(txt, /<cizim_ozeti>/, 'aynı çizim özeti tekrar gönderilmez');
  assert.equal(s.pendingFeedback.length, 0, 'geri bildirim bir kez gider');
});

test('iptal yarım öneri bırakmaz: o turun önerileri iptal, geçmiş geri çekilir, durum hazır', async () => {
  let started;
  const ready = new Promise((r) => { started = r; });
  const tools = mkTools({ slow: { started } });
  const { s, store, doc } = mkSession({ tools, replies: [reply([toolUse('t1', 'propose_line', { x: 5, y: 5 }), toolUse('t2', 'slow_read', {})])] });
  const h0 = docHash(doc);
  const pr = s.send('ekle ve bekle');
  await ready;
  assert.equal(s.status, 'tool');
  assert.equal(store.pending().length, 1, 'tur sürerken öneri açılmıştı');
  assert.equal(s.apply(store.pending()[0].id).ok, false, 'ajan çalışırken uygulanamaz');
  assert.equal(s.cancel(), true);
  const r = await pr;
  assert.equal(r.status, 'cancelled');
  assert.equal(r.kept, false);
  assert.equal(store.pending().length, 0, 'bekleyen yarım öneri yok');
  assert.ok(store.list().every((p) => p.status === 'cancelled'));
  assert.equal(s.status, 'idle');
  assert.deepEqual(s.history, [], 'ilerleme olmadığından ileti geçmişe girmedi');
  assert.equal(docHash(doc), h0);
  assert.ok(s.transcript.some((e) => e.kind === 'notice' && /Durduruldu/.test(e.text)));
});

test('çalışma sürerken yeni sohbet: eski sonuç yeni sohbete yazılmaz; çalışma sırasında bayatlayan öneri geri bildirimi korunur', async () => {
  let started;
  const ready = new Promise((r) => { started = r; });
  const tools = mkTools({ slow: { started } });
  const { s, store } = mkSession({ tools, replies: [reply([toolUse('t1', 'propose_line', { x: 5, y: 5 }), toolUse('t2', 'slow_read', {})])] });
  const pr = s.send('ekle ve bekle');
  await ready;
  s.reset();
  const r = await pr;
  assert.equal(r.status, 'reset');
  assert.ok(s.meter.total().tokens > 0, 'yeni sohbetten önce başlamış çalıştırmanın faturalanan kullanımı sayılır');
  assert.equal(s.transcript.length, 0, 'eski çalıştırmanın olayları yeni sohbete düşmez');
  assert.deepEqual(s.history, []);
  assert.equal(store.pending().length, 0);
  assert.equal(s.status, 'idle');

  // bayatlama çalışma sırasında olursa geri bildirim bir sonraki iletiye kalır
  const doc = mkDoc();
  const target = uids(doc)[0];
  let release;
  const gate = new Promise((r) => { release = r; });
  const prov = createMockProvider({ replies: [
    reply([toolUse('a1', 'propose_recolor', { uid: target })]), say('hazır'),
    async () => { await gate; return say('ikinci'); }, say('üçüncü'),
  ] });
  const s2 = createAgentSession({ getProvider: () => prov, tools: mkTools(), proposals: createProposalStore(), getDoc: () => doc });
  await s2.send('renklendir');
  const [p] = s2.pending();
  const run2 = s2.send('bekle');
  await new Promise((r) => setTimeout(r, 5));
  doc.commit('kullanıcı', [{ id: doc.order[0], before: doc.items.get(doc.order[0]).e, after: { ...doc.items.get(doc.order[0]).e, colorIndex: 9 } }]);
  s2.refresh();
  release();
  await run2;
  assert.equal(s2.pendingFeedback.length, 1, 'çalışma sırasında bayatlayan öneri geri bildirimi silinmez');
  assert.equal(s2.pendingFeedback[0].id, p.id);
  await s2.send('son');
  assert.match(lastUserText(prov.calls[prov.calls.length - 1]), /çizim bu arada değişti/);
});

test('sağlayıcı hatası ve önizlemede vazgeçme: geçmiş bozulmaz, karar geri bildirimi korunur', async () => {
  const { s, store, prov } = mkSession({ replies: [
    reply([toolUse('t1', 'propose_line', { x: 1, y: 1 })]), say('hazır'),
    new ProviderError('auth', 'Anahtar geçersiz (401)'),
    () => { throw Object.assign(new Error('Kullanıcı gönderimi iptal etti'), { code: 'CANCELLED' }); },
    say('tamam'),
  ] });
  await s.send('ekle');
  const [p] = s.pending();
  s.reject(p.id, 'gerek yok');
  const hist = s.history.length;
  const e1 = await s.send('tekrar dene');
  assert.equal(e1.status, 'error');
  assert.equal(s.status, 'error');
  assert.match(s.error.message, /401/);
  assert.equal(s.history.length, hist);
  assert.equal(s.pendingFeedback.length, 1, 'gönderilemeyen geri bildirim kaybolmaz');
  const e2 = await s.send('yine');
  assert.equal(e2.status, 'error');
  assert.equal(s.status, 'idle', 'kullanıcının vazgeçmesi hata değildir');
  assert.ok(s.transcript.some((e) => e.kind === 'notice' && /veri gönderilmedi/.test(e.text)));
  await s.send('son');
  assert.match(lastUserText(prov.calls[prov.calls.length - 1]), /gerek yok/);
  assert.equal(store.get(p.id).status, 'rejected');
});

test('belge değişince bekleyen öneri bayatlar ve modele bildirilir; sağlayıcı yoksa istek atılmaz', async () => {
  const doc = mkDoc();
  const target = uids(doc)[0];
  const { s, store } = mkSession({ doc, replies: [reply([toolUse('t1', 'propose_recolor', { uid: target })]), say('hazır')] });
  await s.send('renklendir');
  const [p] = s.pending();
  doc.commit('kullanıcı', [{ id: doc.order[0], before: doc.items.get(doc.order[0]).e, after: { ...doc.items.get(doc.order[0]).e, colorIndex: 1 } }]);
  const st = s.refresh();
  assert.deepEqual(st.map((x) => x.id), [p.id]);
  assert.equal(store.get(p.id).status, 'stale');
  assert.equal(s.status, 'idle');
  assert.match(decisionFeedback(store.get(p.id)), /çizim bu arada değişti/);

  const none = createAgentSession({ getProvider: () => null, tools: mkTools(), proposals: createProposalStore(), getDoc: () => doc });
  const r = await none.send('merhaba');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no_provider');
  assert.equal(none.status, 'idle');
});

test('yeni sohbet bekleyen önerileri iptal eder; yalnız okuma süzgeci öneri araçlarını gizler', async () => {
  const { s, store } = mkSession({ replies: [reply([toolUse('t1', 'propose_line', { x: 3, y: 3 })]), say('hazır')] });
  await s.send('ekle');
  assert.equal(store.pending().length, 1);
  s.reset();
  assert.equal(store.pending().length, 0);
  assert.equal(s.transcript.length, 0);
  assert.equal(s.status, 'idle');

  const prov = createMockProvider({ replies: [say('yalnız okuyabilirim')] });
  const ro = createAgentSession({ getProvider: () => prov, tools: mkTools(), proposals: createProposalStore(), getDoc: () => mkDoc(), toolFilter: () => ({ kinds: ['read'] }) });
  await ro.send('sor');
  assert.deepEqual(prov.calls[0].tools.map((x) => x.name), ['find_entities']);
});

// ---------------------------------------------------------------- maliyet sayacı
test('ücret tablosu koda gömülmez: tablo yoksa tutar bilinmiyor, kullanıcı tablosuyla hesaplanır', () => {
  const m = createCostMeter();
  assert.deepEqual(m.pricing, []);
  m.add({ input_tokens: 1000, output_tokens: 500 }, { provider: 'p1', model: 'm-a' });
  assert.deepEqual(m.total().amounts, {});
  assert.equal(m.total().unpricedTokens, 1500);
  assert.equal(m.last.cost, null);

  const { items, errors } = normalizePricing(JSON.stringify([
    { provider: '*', model: 'm-*', input: 2, output: 8, currency: 'usd' },
    { provider: 'p1', model: 'm-a', input: 1, output: 4 },
    { model: '', input: 1, output: 1 },
    { model: 'x', input: -1, output: 1 },
  ]));
  assert.equal(items.length, 2);
  assert.equal(errors.length, 2);
  assert.equal(priceFor(items, { provider: 'p1', model: 'm-a' }).input, 1, 'sağlayıcıya özgü tam ad önce');
  assert.equal(priceFor(items, { provider: 'p2', model: 'm-b' }).input, 2, 'önek eşleşmesi');
  assert.equal(priceFor(items, { provider: 'p2', model: 'z' }), null);
  assert.equal(costOf({ input_tokens: 1e6, output_tokens: 5e5 }, items[0]), 6);
  m.setPricing(items);
  m.add({ input_tokens: 1e6, output_tokens: 1e6 }, { provider: 'p2', model: 'm-x' });
  assert.equal(m.total().amounts.USD, 10);
  assert.equal(normalizePricing('{bozuk').errors.length, 1);

  assert.equal(budgetBlock(m, {}), '');
  assert.match(budgetBlock(m, { maxSessionTokens: 1000 }), /token sınırı/);
  assert.match(budgetBlock(m, { maxCost: { amount: 5, currency: 'USD' } }), /harcama sınırı/);
  assert.equal(budgetBlock(m, { maxCost: { amount: 50, currency: 'USD' } }), '');

  // kaynakta model kimliği / fiyat tablosu yok
  for (const f of ['src/ui/agent-panel.js', 'src/ui/agent-proposal.js', 'src/ext/agent.js']) {
    const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /claude-|gpt-[0-9]|gemini|sonnet|haiku|llama[0-9]/i, f);
  }
});

test('oturum sayacı her çalıştırmanın kullanımını ekler; oturum sınırı aşılınca gönderim engellenir', async () => {
  const { s, prov } = mkSession({ replies: [say('a'), say('b')], limits: () => ({ maxSessionTokens: 100 }) });
  await s.send('bir');
  assert.equal(s.meter.total().tokens, 120);
  const r = await s.send('iki');
  assert.equal(r.reason, 'budget');
  assert.equal(prov.calls.length, 1, 'sınırda istek atılmaz');
});

// ---------------------------------------------------------------- öneri kartı modeli
test('öneri farkı: ekleme / değiştirme alanları / silme / katman / değişken; belge değişmez', () => {
  const doc = mkDoc();
  const [u0, u1] = uids(doc);
  const h0 = docHash(doc);
  const p = {
    id: 'p1', status: 'pending', label: 'Düzenle', rationale: 'neden', text: '+1 ~1 −1',
    ops: [
      { op: 'add', uid: 'NEW1', entity: line(0, 100, { layer: 'KABLO' }) },
      { op: 'mod', uid: u0, patch: { colorIndex: 5, layer: 'KABLO' } },
      { op: 'del', uid: u1 },
      { op: 'layer', name: 'AYDINLATMA', props: { color: '#ffff00' } },
      { op: 'setvar', name: 'ltscale', value: 2 },
    ],
  };
  const d = proposalDiff(p, doc);
  assert.deepEqual(d.counts, { added: 1, modified: 1, deleted: 1, other: 2 });
  const mod = d.rows.find((r) => r.kind === 'mod');
  assert.deepEqual(mod.fields.map((f) => f.key), ['colorIndex', 'layer']);
  assert.equal(mod.fields.find((f) => f.key === 'layer').before, '0');
  assert.equal(mod.fields.find((f) => f.key === 'layer').after, 'KABLO');
  assert.ok(d.rows.some((r) => r.kind === 'layer' && /AYDINLATMA/.test(r.label)));
  assert.ok(d.rows.some((r) => r.kind === 'setvar' && r.name === 'LTSCALE'));
  const pv = previewEntities(p, doc);
  assert.equal(pv.added.length, 1);
  assert.equal(pv.added[0].uid, 'NEW1');
  assert.equal(pv.modified[0].after.colorIndex, 5);
  assert.equal(pv.deleted[0].uid, u1);
  assert.equal(docHash(doc), h0, 'fark hesabı belgeyi değiştirmez');
  // ekle + sil etkisiz; null alanı siler
  const sim = simulateOps(doc, [{ op: 'add', uid: 'X', entity: line(0, 0) }, { op: 'del', uid: 'X' }, { op: 'mod', uid: u0, patch: { layer: null } }]);
  assert.equal(sim.has('X'), false);
  assert.equal('layer' in sim.get(u0).after, false);
  const card = proposalCard(p, doc, { canUndo: false });
  assert.equal(card.actions.apply, true);
  assert.equal(card.actions.reject, true);
  assert.equal(card.actions.undo, false);
  assert.equal(card.actions.zoom, true);
  assert.equal(proposalCard({ ...p, status: 'applied' }, doc, { canUndo: true }).actions.undo, true);
  assert.equal(proposalCard({ ...p, status: 'rejected' }, doc).actions.apply, false);
  assert.match(statusText({ status: 'rejected', reason: 'x' }), /Reddedildi: x/);
});

test('karara bağlanan öneri kartı açılıştaki farkı gösterir (uygulamadan sonra yeniden hesaplanmaz)', async () => {
  const { s, store, doc } = mkSession({ replies: [reply([toolUse('t1', 'propose_line', { x: 7, y: 7 })]), say('hazır')] });
  await s.send('ekle');
  const [p] = s.pending();
  const opened = proposalDiff(p, doc);
  assert.equal(opened.counts.added, 1);
  s.apply(p.id);
  const after = store.get(p.id);
  assert.equal(proposalDiff(after, doc).counts.added, 0, 'uygulanmış belgeye göre yeniden hesaplanan fark boş kalır');
  const card = proposalCard(after, doc, { diff: opened, canUndo: s.canUndo(p.id) });
  assert.equal(card.diff.counts.added, 1);
  assert.equal(card.actions.undo, true);
  assert.equal(card.actions.apply, false);
});

test('yardımcılar: değer biçimi, alan farkı, kutu birleşimi', () => {
  assert.equal(formatValue(undefined), '—');
  assert.equal(formatValue(1 / 3), '0.333333');
  assert.equal(formatValue('a'.repeat(200), 10).length, 10);
  assert.deepEqual(fieldChanges({ a: 1, uid: 'u' }, { a: 2, uid: 'v' }).map((f) => f.key), ['a']);
  assert.deepEqual(unionBounds([[0, 0, 1, 1], null, [2, -1, 3, 0.5]]), [0, -1, 3, 1]);
  assert.equal(unionBounds([]), null);
});

// ---------------------------------------------------------------- eklenti kaydı
test('AJAN eklentisi: komutlar kayıtlı, inceleme modunda yasak, sağlayıcı yalnız agentPrivacy yolundan', async () => {
  const ext = await import('../src/ext/agent.js');
  for (const a of ['AJAN', 'AI', 'ASISTAN', 'ASİSTAN']) assert.equal(registry.commands[a], 'agentChat', a);
  assert.equal(typeof registry.actions.agentChat, 'function');
  assert.ok(registry.tabs.some((x) => x.key === 'agent'));
  assert.ok(REVIEW_DENY.includes('agentChat'));
  assert.equal(classifyCommand('agentChat'), 'deny');

  const raw = { complete: async () => { throw new Error('ham sağlayıcı kullanılmamalı'); } };
  const priv = createMockProvider({ replies: [] });
  let asked = null;
  setAgentProviders({ active: 'p1', get: () => ({ id: 'p1', model: 'm' }), list: () => [], provider: () => raw, onChange: () => () => {} });
  setAgentPrivacy(null);
  assert.equal(ext.sessionProvider(), null, 'gizlilik katmanı yoksa ham sağlayıcıya düşülmez');
  setAgentPrivacy({ provider: (id) => { asked = id; return priv; } });
  try {
    assert.equal(ext.sessionProvider(), priv);
    assert.equal(asked, 'p1');
  } finally { setAgentPrivacy(null); setAgentProviders(null); }
  // varsayılan ayarlarda ücret tablosu boş
  assert.deepEqual(ext.DEFAULT_SETTINGS.pricing, []);
  assert.deepEqual(ext.uiSettings().pricing, []);
});

// ---------------------------------------------------------------- inceleme düzeltmeleri
test('engel (inceleme modu): gönderim, Uygula ve Geri al reddedilir; sağlayıcı çağrılmaz, belge değişmez', async () => {
  let block = '';
  const { s, store, doc, prov } = mkSession({ replies: [reply([toolUse('t1', 'propose_line', { x: 3, y: 3 })]), say('hazır'), say('x')], blocked: () => block });
  await s.send('ekle');
  const [p] = s.pending();
  block = 'İnceleme modu';
  const h0 = docHash(doc);
  const r = await s.send('bir daha');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'blocked');
  assert.equal(prov.calls.length, 2, 'engelliyken sağlayıcıya istek gitmez');
  assert.equal(s.blocked, 'İnceleme modu');
  const a = s.apply(p.id);
  assert.equal(a.ok, false);
  assert.equal(store.get(p.id).status, 'pending');
  assert.equal(docHash(doc), h0);
  assert.equal(doc.undoStack.length, 0);
  block = '';
  assert.equal(s.apply(p.id).ok, true);
  block = 'İnceleme modu';
  assert.equal(s.undo(p.id).ok, false);
  assert.equal(doc.undoStack.length, 1, 'engelliyken geri alınmaz');
});

test('commit engellenirse (yeni geri alma adımı yok) öneri uygulanmış sayılmaz; kullanıcının önceki adımı öneriye bağlanmaz', async () => {
  const { s, store, doc } = mkSession({ replies: [reply([toolUse('t1', 'propose_line', { x: 7, y: 7 })]), say('hazır')] });
  doc.addEntities('kullanıcının adımı', [line(900, 900)]);
  await s.send('ekle');
  const [p] = s.pending();
  const realCommit = doc.commit;
  doc.commit = () => undefined; // salt okunur koruma gibi: değişiklik kabul edilmez
  const a = s.apply(p.id);
  doc.commit = realCommit;
  assert.equal(a.ok, false);
  assert.equal(store.get(p.id).status, 'pending', 'öneri beklemeye döner');
  assert.equal(s.pendingFeedback.length, 0, '"uygulandı" geri bildirimi kuyruğa girmez');
  assert.equal(s.canUndo(p.id), false);
  assert.equal(doc.undoStack.length, 1);
  assert.equal(s.undo(p.id).ok, false, 'Geri al kullanıcının önceki adımını geri almaz');
  assert.equal(doc.undoStack.length, 1);
});

test('Ctrl+Z / Ctrl+Y: uygulanan önerinin durumu belgeden çıkarılır, kart ve modele dönen geri bildirim güncellenir', async () => {
  const { s, store, doc, prov } = mkSession({ replies: [reply([toolUse('t1', 'propose_line', { x: 9, y: 9 })]), say('hazır'), say('a'), say('b'), say('c')] });
  await s.send('ekle');
  const [p] = s.pending();
  assert.equal(s.apply(p.id).ok, true);
  await s.send('tamam'); // "uygulandı" geri bildirimi gider
  assert.match(lastUserText(prov.calls[2]), /uyguladı/);
  doc.undo(); // panel düğmesi değil, Ctrl+Z
  assert.equal(s.canUndo(p.id), false);
  assert.equal(store.get(p.id).undone, true, 'Ctrl+Z ile geri alınan öneri "geri alındı" görünür');
  assert.match(statusText(store.get(p.id)), /geri alındı/);
  await s.send('şimdi');
  assert.match(lastUserText(prov.calls[3]), /geri aldı/);
  // panelden Geri al değil; Ctrl+Y ile yeniden uygulandı
  doc.redo();
  assert.equal(s.syncUndo(), true);
  assert.equal(store.get(p.id).undone, false);
  assert.equal(s.canUndo(p.id), true);
  await s.send('ya şimdi');
  const txt = lastUserText(prov.calls[4]);
  assert.doesNotMatch(txt, /geri aldı/, 'yinelenen öneri için "önceki hâlinde" denmez');
  assert.match(txt, /uyguladı/);
  // panel Geri al + Ctrl+Y
  assert.equal(s.undo(p.id).ok, true);
  doc.redo();
  s.syncUndo();
  assert.equal(store.get(p.id).undone, false);
  assert.doesNotMatch(decisionFeedback(store.get(p.id)), /geri aldı/);
});

test('para birimi: simgeler ISO koduna çevrilir; ₺ tablosu ile TRY sınırı birlikte işler', () => {
  assert.equal(normCurrency('₺'), 'TRY');
  assert.equal(normCurrency('$'), 'USD');
  assert.equal(normCurrency('€'), 'EUR');
  assert.equal(normCurrency('£'), 'GBP');
  assert.equal(normCurrency('try'), 'TRY');
  assert.equal(normCurrency(''), 'USD');
  assert.equal(normCurrency('DOLAR'), null);
  const { items, errors } = normalizePricing([{ model: 'm', input: 1e6, output: 0, currency: '₺' }, { model: 'n', input: 1, output: 1, currency: 'XX1' }]);
  assert.equal(items.length, 1);
  assert.equal(items[0].currency, 'TRY');
  assert.equal(errors.length, 1, 'geçersiz para birimi sessizce USD sayılmaz');
  const m = createCostMeter({ pricing: items });
  m.add({ input_tokens: 200, output_tokens: 0 }, { provider: 'p', model: 'm' });
  assert.match(budgetBlock(m, { maxCost: { amount: 100, currency: 'TRY' } }), /harcama sınırı/);
  assert.match(budgetBlock(m, { maxCost: { amount: 100, currency: '₺' } }), /harcama sınırı/);
});

test('fark tek geçişte: çok UID içeren öneri doğru fark verir', () => {
  const doc = mkDoc(5);
  const us = uids(doc);
  const d = proposalDiff({ ops: [...us.slice(0, 4).map((u) => ({ op: 'mod', uid: u, patch: { colorIndex: 2 } })), { op: 'del', uid: us[4] }, { op: 'add', uid: 'yeni-1', entity: line(0, 300) }] }, doc);
  assert.deepEqual(d.counts, { added: 1, modified: 4, deleted: 1, other: 0 });
  assert.ok(d.rows.filter((r) => r.kind === 'mod').every((r) => r.fields.some((f) => f.key === 'colorIndex' && f.after === 2)));
});

test('AJAN eklentisi: VCREVIEW=1 iken oturum gönderimi reddeder', async () => {
  const ext = await import('../src/ext/agent.js');
  if (getSysvar('VCREVIEW') === undefined) registerSysvar('VCREVIEW', { type: 'int', init: 0, values: [0, 1], scope: 'session' });
  assert.equal(ext.reviewBlock(), '');
  setSysvar('VCREVIEW', 1);
  try {
    assert.match(ext.reviewBlock(), /İnceleme modunda/);
    assert.equal(ext.session.blocked, ext.reviewBlock());
    const r = await ext.session.send('merhaba');
    assert.equal(r.reason, 'blocked');
  } finally { setSysvar('VCREVIEW', 0); }
  assert.equal(ext.session.blocked, '');
});
