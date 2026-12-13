// Dalga 2c-3 gözden geçirme düzeltmeleri: çok belgeli DTNUM commit'i (src/multicommit.js), yön sırasından bağımsız
// teklik denetimi ve {N}'siz şablonda doğrusal ek araması (src/devtag.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { registerCommitHook } from '../src/ext-api.js';
import { ensureData, normalizeData } from '../src/projstruct.js';
import { collectDevices, planNumbering, assignmentChanges, checkDevices, setTag, getTag, DT_TAG, FN_TAG, LOC_TAG } from '../src/devtag.js';
import { commitAcross } from '../src/multicommit.js';
import { budget } from './_env.js';

const BLK = (name) => ({ name, basePoint: { x: 0, y: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: -0.4, y: -0.5 }, endPoint: { x: 0.4, y: 0.5 } }] });
const INS = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, rotation: 0, ...extra });
function makeDoc(ents = []) {
  const doc = new CadDocument();
  doc.blocks.set('VC_MCB', BLK('VC_MCB'));
  const ids = ents.length ? doc.addEntities('ekle', ents) : [];
  return { doc, ids };
}
function addLayout(doc, name, tab, paperEnts) {
  const L = { name, tab, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: paperEnts, viewports: [] };
  doc.layouts.push(L);
  return L;
}

test('DTNUM çok belgeli: öteki pafta kendi commit hattından geçer, sonraki düzenleme geri almada kaybolmaz', () => {
  const { doc: md, ids } = makeDoc([INS('VC_MCB', 5000, 5000)]);
  addLayout(md, 'S2', 1, [INS('VC_MCB', 100, 100)]);
  const d = ensureData(md);
  const devs = collectDevices(md, d);
  assert.equal(devs.length, 2);
  const pd = md.layouts[0]._doc;
  assert.ok(pd);
  const pid = devs.find((x) => x.doc === pd).id;
  const seen = [];
  const off = registerCommitHook(({ doc, kind, op }) => seen.push([doc === md ? 'model' : doc === pd ? 'pafta' : '?', kind, op.changes.length, op.hooks?.journal?.cmd ?? null]));
  try {
    const plan = planNumbering(devs, { mode: 'new', scope: 'project' });
    assert.equal(plan.assign.length, 2);
    const per = assignmentChanges(plan.assign, (e) => md.blocks.get(e.name));
    const r = commitAcross(md, per, 'DTNUM', { journal: { cmd: 'DTNUM' } });
    assert.equal(r.linked, 1);
    // her iki belge de bildirildi (işlem günlüğü pafta değişikliğini de görür)
    assert.deepEqual(seen.map((s) => s.slice(0, 2)), [['pafta', 'commit'], ['model', 'commit']]);
    assert.ok(seen.every((s) => s[3] === 'DTNUM'));
    assert.equal(pd.undoStack.at(-1).label, 'DTNUM', 'pafta belgesinin kendi geri alma yığınında');
    const ptag = getTag(pd.items.get(pid).e, DT_TAG), mtag = getTag(md.items.get(ids[0]).e, DT_TAG);
    assert.ok(ptag && mtag && ptag !== mtag);

    // bağlı geri al / yinele (araya düzenleme girmeden): ikisi birlikte
    md.undo();
    assert.equal(getTag(pd.items.get(pid).e, DT_TAG), null);
    assert.equal(getTag(md.items.get(ids[0]).e, DT_TAG), null);
    md.redo();
    assert.equal(getTag(pd.items.get(pid).e, DT_TAG), ptag);
    assert.equal(getTag(md.items.get(ids[0]).e, DT_TAG), mtag);

    // paftada sonradan taşı → modelden geri al: taşıma ve pafta etiketi korunur (yalnız model adımı geri alınır)
    const before = structuredClone(pd.items.get(pid).e), after = structuredClone(before);
    after.insertionPoint = { x: 200, y: 200, z: 0 };
    pd.commit('TASI', [{ id: pid, before, after }]);
    md.undo();
    const pe = pd.items.get(pid).e;
    assert.deepEqual([pe.insertionPoint.x, pe.insertionPoint.y], [200, 200], 'taşıma kaybolmadı');
    assert.equal(getTag(pe, DT_TAG), ptag);
    assert.equal(getTag(md.items.get(ids[0]).e, DT_TAG), null);
    // pafta kendi yığınında tutarlı: TASI, sonra DTNUM geri alınabilir
    assert.equal(pd.undo(), 'TASI');
    assert.equal(pd.undo(), 'DTNUM');
    assert.equal(getTag(pd.items.get(pid).e, DT_TAG), null);
    // model yinelemesi, kendi başına geri alınmış pafta adımını yeniden uygulamaz
    md.redo();
    assert.equal(getTag(md.items.get(ids[0]).e, DT_TAG), mtag);
    assert.equal(getTag(pd.items.get(pid).e, DT_TAG), null);
  } finally { off(); }
});

test('commitAcross: geçerli belgede değişiklik yoksa da adım açılır, kancalar çalışır', () => {
  const { doc: md } = makeDoc([]);
  const { doc: other, ids } = makeDoc([INS('VC_MCB', 0, 0)]);
  const b = structuredClone(other.items.get(ids[0]).e), a = structuredClone(b);
  setTag(a, DT_TAG, '-F7');
  let state = 'after';
  commitAcross(md, new Map([[other, [{ id: ids[0], before: b, after: a }]]]), 'YAPI', { undo: () => { state = 'before'; }, redo: () => { state = 'after'; } });
  assert.equal(md.undoStack.length, 1);
  md.undo();
  assert.equal(state, 'before');
  assert.equal(getTag(other.items.get(ids[0]).e, DT_TAG), null);
  md.redo();
  assert.equal(state, 'after');
  assert.equal(getTag(other.items.get(ids[0]).e, DT_TAG), '-F7');
});

test('planNumbering: projenin yön sırası varsayılandan farklıyken çakışan tanım atanmaz', () => {
  const ent = (dt) => { const e = INS('VC_MCB', 0, 0); setTag(e, FN_TAG, '=X'); setTag(e, LOC_TAG, '+Y'); if (dt) setTag(e, DT_TAG, dt); return e; };
  const e1 = ent('-F1'), e2 = ent(null); e2.insertionPoint = { x: 10, y: 0, z: 0 };
  const { doc } = makeDoc([e1, e2]);
  const data = normalizeData({ order: ['+', '=', '-'] });
  const devs = collectDevices(doc, data);
  assert.equal(devs.find((x) => x.dt).full, '+Y=X-F1', 'tam tanım projenin sırasıyla');
  const plan = planNumbering(devs, { mode: 'new', scope: 'project' });
  assert.equal(plan.assign.length, 1);
  assert.notEqual(plan.assign[0].dt, '-F1');
  assert.equal(plan.assign[0].dt, '-F2');
  // {N}'siz şablonda da
  const p2 = planNumbering(devs, { mode: 'new', tpl: '{L}1', scope: 'project' });
  assert.equal(p2.assign[0].dt, '-F1.1');
  for (const [dd, ch] of assignmentChanges(plan.assign)) dd.commit('DTNUM', ch);
  assert.equal(checkDevices(collectDevices(doc, data)).duplicates.length, 0);
});

test('planNumbering: {N}\'siz şablonda ekler doğrusal sürede, sıra ve teklik korunur', () => {
  const ents = [];
  for (let i = 0; i < 3000; i++) ents.push(INS('VC_MCB', i * 10, 0));
  const { doc } = makeDoc(ents);
  const devs = collectDevices(doc, ensureData(doc));
  const t0 = Date.now();
  const plan = planNumbering(devs, { mode: 'all', tpl: '{L}', scope: 'project' });
  const ms = Date.now() - t0;
  assert.equal(plan.assign.length, 3000);
  assert.deepEqual(plan.assign.slice(0, 3).map((a) => a.dt), ['-F', '-F.1', '-F.2']);
  assert.equal(plan.assign[2999].dt, '-F.2999');
  assert.equal(new Set(plan.assign.map((a) => a.dt)).size, 3000);
  assert.ok(ms < budget(1500), `çok yavaş: ${ms} ms`);
});

test('planNumbering: {N}\'siz şablonda dolu ekler atlanır (ara boşluk doldurulur)', () => {
  const ents = [INS('VC_MCB', 0, 0), INS('VC_MCB', 10, 0), INS('VC_MCB', 20, 0)];
  setTag(ents[0], DT_TAG, '-F.1'); ents[0]._dtLock = true;
  const { doc } = makeDoc(ents);
  const plan = planNumbering(collectDevices(doc, ensureData(doc)), { mode: 'all', tpl: '{L}', scope: 'project' });
  assert.deepEqual(plan.assign.map((a) => a.dt), ['-F', '-F.2']);
});
