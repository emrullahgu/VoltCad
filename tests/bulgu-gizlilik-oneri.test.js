// Bulgu (gizlilik): ajan önerisi uygulanmadan ÖNCE kullanıcıya gösterilmeyen değişiklikler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { createProposalStore, applyProposal } from '../src/agent/proposals.js';
import { proposalDiff } from '../src/ui/agent-proposal.js';

const mkDoc = () => {
  const d = new CadDocument();
  d.layers.set('0', { name: '0', color: '#ffffff', off: false, frozen: false, locked: false });
  d.layers.set('SIGORTA', { name: 'SIGORTA', color: '#ff0000', off: false, frozen: true, locked: true });
  return d;
};
const propose = (doc, ops) => { const store = createProposalStore(); const r = store.create({ ops, label: 'x' }, { doc }); assert.equal(r.ok, true, JSON.stringify(r.errors)); return { store, p: r.proposal }; };
const shown = (d) => JSON.stringify(d.rows);

test('eklenen yazı / blok özniteliği / tablo içeriği kartta görünür', () => {
  const doc = mkDoc();
  const { p } = propose(doc, [
    { op: 'add', entity: { type: 'TEXT', layer: '0', startPoint: { x: 0, y: 0 }, textHeight: 1, text: 'SIGORTA 63A' } },
    { op: 'add', entity: { type: 'INSERT', layer: '0', name: 'PRIZ', insertionPoint: { x: 0, y: 0 }, attribs: [{ tag: 'GUC', text: '9999 W' }] } },
  ]);
  const s = shown(proposalDiff(p, doc));
  assert.match(s, /SIGORTA 63A/);
  assert.match(s, /PRIZ/);
  assert.match(s, /9999 W/);
});

test('blok tanımı önerisinin içindeki yazılar kartta görünür', () => {
  const doc = mkDoc();
  const { p } = propose(doc, [{ op: 'block', name: 'ETIKET', def: { basePoint: { x: 0, y: 0 }, entities: [{ type: 'TEXT', layer: '0', startPoint: { x: 0, y: 0 }, textHeight: 1, text: 'YANLIS ETIKET' }] } }]);
  assert.match(shown(proposalDiff(p, doc)), /YANLIS ETIKET/);
});

test('katman replace: kartta gösterilen alanlar uygulananla aynıdır (kilit / dondurma sessizce kalkmaz)', () => {
  const doc = mkDoc();
  const { store, p } = propose(doc, [{ op: 'layer', name: 'SIGORTA', replace: true, props: { color: '#ff0000' } }]);
  const keys = proposalDiff(p, doc).rows.find((r) => r.kind === 'layer').fields.map((f) => f.key);
  assert.equal(applyProposal(store, p.id, doc, { approved: true }).ok, true);
  assert.equal(doc.layers.get('SIGORTA').locked, false);
  assert.deepEqual(keys, ['frozen', 'locked']);
});

test('sistem değişkeninin eski değeri kartta görünür', () => {
  const doc = mkDoc();
  const { p } = propose(doc, [{ op: 'setvar', name: 'LTSCALE', value: 7 }]);
  const f = proposalDiff(p, doc).rows.find((r) => r.kind === 'setvar').fields[0];
  assert.deepEqual([f.before, f.after], [1, 7]);
});
