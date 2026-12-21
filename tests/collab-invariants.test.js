// collab-invariants (Dalga 4C): kısıt, ilişkili nesne ve hesap tutarlılığı — "yazar çözer", tek onarım kiracısı.
// Kabul (plan §3.5):
//   - Uzunluk kısıtı ile uç noktası sürükleme yarışında iki eş aynı son duruma varır ve tam olarak bir onarım commit'i oluşur.
//   - Başvurulan nesne silinince kısıt iki eşte de kalkar.
//   - planegcs belirlenimcilik testi yapılır. Sonuç farklı çıksa bile "yazar çözer" kuralı zorunludur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { registerCommitHook } from '../src/ext-api.js';
import { crdt as A, createCrdtDoc } from '../src/collab/crdt-adapter.js';
import { readSnapshot, canonicalVcad } from '../src/collab/model.js';
import { bindDocument, compareDocToCrdt } from '../src/collab/binding.js';
import { checkInvariants, registerInvariant, INVARIANT_KINDS as K, RESIDUAL_TOL, findingsSig } from '../src/collab/invariants.js';
import { createRepairTenant, planRepair, tenantRank, sortPeers, knownClients, REPAIR_ROOT } from '../src/collab/repair.js';
import { maxResidual, workCopy, solve as solveCons } from '../src/constraints.js';
import * as cons from '../src/constraints.js';
import { loadGcs, gcsReady, setGcsEnabled } from '../src/gcs-adapter.js';
import { associateDim } from '../src/dimassoc.js';
import { canonicalJson } from '../src/plugin-host.js';

const P = (x, y) => ({ x, y, z: 0 });
const line = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', startPoint: P(x1, y1), endPoint: P(x2, y2) });

// ------------------------------------------------------------------ sanal ağ, sahte saat, oturum

/** Sanal ağ (collab-binding testindeki gibi): delay=true iken iletiler deliver() çağrılana dek bekler */
function network() {
  const peers = [], queue = [];
  const net = {
    peers, queue, delay: false,
    add(p) {
      peers.push(p);
      A.onUpdate(p.y, (u, origin) => {
        if (origin === 'net') return;
        for (const q of peers) if (q !== p && !q.offline) { if (net.delay) queue.push([q, u]); else A.applyUpdate(q.y, u, 'net'); }
      });
    },
    deliver() { let n = 0; while (queue.length) { const [q, u] = queue.shift(); A.applyUpdate(q.y, u, 'net'); n++; } return n; },
  };
  return net;
}

/** Sahte saat: zamanlayıcılar sırayla çalışır (gerçek bekleme yok) */
function clock() {
  let now = 0, seq = 0;
  const q = [];
  return {
    schedule: (fn, ms) => { const h = { at: now + ms, fn, s: seq++ }; q.push(h); return h; },
    cancel: (h) => { const i = q.indexOf(h); if (i >= 0) q.splice(i, 1); },
    /** ms kadar ilerlet (varsayılan: bütün bekleyenler) */
    run(ms = Infinity) {
      const end = now + ms;
      for (;;) {
        q.sort((a, b) => a.at - b.at || a.s - b.s);
        if (!q.length || q[0].at > end) break;
        const h = q.shift();
        now = h.at;
        h.fn();
      }
      if (Number.isFinite(end)) now = end;
    },
    get pending() { return q.length; },
    get now() { return now; },
  };
}

/** A oturumu açar, diğerleri katılır; her eşin onarım kiracısı vardır */
function session(seedDoc, { ids = [1000, 1001], peers = null, solveSpy = true, project = null } = {}) {
  const net = network();
  const clk = clock();
  const out = [];
  ids.forEach((cid, i) => {
    const doc = i === 0 ? seedDoc : new CadDocument();
    const y = createCrdtDoc({ clientId: cid });
    if (i > 0) A.applyUpdate(y, A.encodeState(out[0].y), 'net');
    const p = { doc, y, name: String.fromCharCode(65 + i), cid, solves: 0 };
    p.b = bindDocument(doc, y, { mode: i === 0 ? 'publish' : 'join', fields: [], peer: p.name, remotePeer: 'peer' });
    p.r = createRepairTenant({
      doc, crdtDoc: y, binding: p.b, selfId: cid, peers: peers ? () => peers : () => ids,
      schedule: clk.schedule, cancel: clk.cancel, project: project ? () => project(p) : undefined,
      solve: solveSpy ? (d) => { p.solves++; return d.solveConstraints(new Set()); } : undefined,
    });
    net.add(p);
    out.push(p);
  });
  return { net, clk, peers: out };
}

/** Ağı ve saati sessizleşene dek çalıştır: saat 50 ms adımlarla ilerler, her adımdan sonra ağ teslim eder (ağ gecikmesi < 50 ms) */
function settle(net, clk, maxMs = 60000) {
  for (let ms = 0; ms <= maxMs; ms += 50) {
    net.deliver();
    if (!net.queue.length && !clk.pending) return;
    clk.run(50);
  }
  throw new Error('sessizleşmedi');
}

const findUid = (doc, uid) => { for (const it of doc.items.values()) if (it.e.uid === uid) return it; return null; };
function docDigest(doc) { const v = canonicalVcad(doc.toNative()); delete v.docExt; return canonicalJson(v); }
const crdtDigest = (y) => { const s = readSnapshot(A, y); return canonicalJson({ ...s, blobs: Object.keys(s.blobs).sort() }); };
function assertConverged(peers, msg = '') {
  const d0 = docDigest(peers[0].doc), c0 = crdtDigest(peers[0].y);
  for (const p of peers) {
    assert.equal(crdtDigest(p.y), c0, `${msg} CRDT ${p.name} farklı`);
    assert.equal(docDigest(p.doc), d0, `${msg} belge ${p.name} farklı`);
    const cmp = compareDocToCrdt(p.doc, p.y);
    assert.ok(cmp.equal, `${msg} ${p.name}: belge ↔ CRDT farkı: ${cmp.diff.join(', ')}`);
    assert.equal(p.b.stats.echoWrites, 0, `${msg} ${p.name}: yansıma yazımı`);
  }
}
const totalRepairs = (peers) => peers.reduce((s, p) => s + p.r.stats.repairs, 0);
const residual = (doc) => maxResidual(workCopy(doc), doc.constraints);

/** 10 birim çizgi + LEN = 10 kısıtı */
function lenDoc() {
  const doc = new CadDocument();
  const [id] = doc.addEntities('Çizgi', [line(0, 0, 10, 0)]);
  doc.addConstraint({ type: 'LEN', a: { id }, value: 10 });
  return { doc, id, uid: doc.items.get(id).e.uid };
}

/** Uzunluk / sürükleme yarışı: A ucu sürükler (yerelde çözer), B kısıt değerini 20 yapar (yerelde çözer) */
function lengthDragRace(ids) {
  const { doc, uid } = lenDoc();
  const s = session(doc, { ids });
  const [a, b] = s.peers;
  s.net.delay = true;
  // A: bitiş ucunu (12, 5) noktasına sürükle — commit kısıtı çözer ("yazar çözer")
  const itA = findUid(a.doc, uid);
  const moved = structuredClone(itA.e); moved.endPoint = P(12, 5);
  a.doc.commit('Sürükle', [{ id: itA.id, before: structuredClone(itA.e), after: moved }]);
  assert.ok(residual(a.doc) <= RESIDUAL_TOL, 'A yerelde çözdü');
  // B: uzunluk değeri 20 — değer değişikliği + yerel çözüm tek adım
  const c = b.doc.constraints[0];
  const old = c.value;
  c.value = 20;
  b.doc.commit('Kısıt değeri', b.doc.solveConstraints(new Set()), { undo: () => { c.value = old; }, redo: () => { c.value = 20; } });
  assert.ok(residual(b.doc) <= RESIDUAL_TOL, 'B yerelde çözdü');
  s.net.deliver();
  const violated = [a, b].map((p) => residual(p.doc) > RESIDUAL_TOL);
  assert.equal(violated[0], violated[1], 'birleşik durum iki eşte aynı');
  return { ...s, a, b, uid, violated: violated[0] };
}

// ------------------------------------------------------------------ kiracı seçimi

test('kiracı seçimi belirlenimci: en küçük kimlik sıra 0, sayısal kimlikler sayı olarak sıralanır', () => {
  assert.deepEqual(sortPeers([1001, 999, '1000', 999]), ['999', '1000', '1001']);
  assert.equal(tenantRank(999, [1001, 1000]), 0);
  assert.equal(tenantRank(1001, [1000, 999]), 2);
  assert.equal(tenantRank('b', ['a', 'c']), 1);
  const y = createCrdtDoc({ clientId: 42 });
  A.transact(y, () => A.setField(A.putRecord(A.root(y, 'meta'), 'x', {}), 'a', 1));
  assert.deepEqual(knownClients(y), [42], 'yedek eş listesi: CRDT istemcileri');
});

// ------------------------------------------------------------------ kabul 1: uzunluk / sürükleme yarışı

for (const engine of ['yedek', 'planegcs']) {
  test(`uzunluk kısıtı ↔ uç sürükleme yarışı (${engine}): iki eş aynı son duruma varır, tam olarak bir onarım commit'i`, async (t) => {
    if (engine === 'planegcs') {
      setGcsEnabled(true);
      if (!(await loadGcs()) || !gcsReady()) { t.skip('PlaneGCS yüklenemedi'); return; }
    } else setGcsEnabled(false);
    try {
      let sawViolation = false;
      // İki istemci kimliği sırası: CRDT alan grubu kazananı kimliğe bağlıdır; birinde geometri A'nın, değer B'nin olur
      for (const ids of [[1000, 1001], [1001, 1000]]) {
        const r = lengthDragRace(ids);
        const { a, b, net, clk } = r;
        const tenant = ids[0] < ids[1] ? a : b, other = tenant === a ? b : a;
        const commits = [];
        const off = registerCommitHook(({ doc, kind, op }) => { if ((doc === a.doc || doc === b.doc) && op?.hooks?.collabRepair) commits.push([doc === a.doc ? 'A' : 'B', kind]); });
        try { settle(net, clk); } finally { off(); }
        assertConverged([a, b], `kimlikler ${ids}`);
        for (const p of [a, b]) assert.ok(residual(p.doc) <= RESIDUAL_TOL, `${p.name}: kısıt sağlanıyor (${residual(p.doc)})`);
        const n = totalRepairs([a, b]);
        if (r.violated) {
          sawViolation = true;
          assert.equal(n, 1, `tam olarak bir onarım (kimlikler ${ids})`);
          assert.deepEqual(commits, [[tenant.name, 'commit']], 'onarım commit\'i yalnız kiracıda, tek adım');
          assert.equal(a.r.log().length, 1, 'onarım günlüğünde tek kayıt');
          assert.deepEqual(a.r.log(), b.r.log(), 'günlük iki eşte aynı');
          assert.equal(a.r.log()[0].ok, true);
          assert.equal(other.solves, 0, 'kiracı olmayan eş çözücü çalıştırmaz (yazar çözer)');
          assert.equal(other.r.stats.solverCalls, 0);
          assert.equal(tenant.solves, 1);
          assert.ok(!tenant.doc.undoStack.some((op) => op.hooks?.collabRepair), 'onarım geri al yığınına girmez');
          // B'nin değeri (20) korunur: onarım geometriyi kısıta uydurur
          assert.equal(a.doc.constraints[0].value, 20);
        } else {
          assert.equal(n, 0, 'birleşim tutarlıysa onarım yok');
          assert.equal(a.r.log().length, 0);
        }
        // sessizlik: yeni denetim onarım üretmez
        for (const p of [a, b]) assert.notEqual(p.r.check({ full: true }).action, 'repaired');
        assert.equal(totalRepairs([a, b]), n);
        for (const p of [a, b]) { p.r.destroy(); p.b.destroy(); }
      }
      assert.ok(sawViolation, 'kimlik sıralarından birinde birleşik durum kısıtı bozmalı (test senaryosu geçerli)');
    } finally { setGcsEnabled(true); }
  });
}

test('yazar çözer: uzak adım kısıt çözmez (çözücü çağrılmaz), yalnız yerel commit çözer', () => {
  setGcsEnabled(false);
  try {
    const { doc, uid } = lenDoc();
    const { peers: [a, b] } = session(doc);
    const itA = findUid(a.doc, uid);
    const moved = structuredClone(itA.e); moved.endPoint = P(12, 5);
    a.doc.commit('Sürükle', [{ id: itA.id, before: structuredClone(itA.e), after: moved }]); // A çözer, B hemen alır
    const info = cons.lastSolveInfo;
    // B'ye yeni bir uzak adım: A çizgiyi yeniden sürükler; B'de çözücü ÇALIŞMAMALI → lastSolveInfo nesnesi değişmez
    // (A yerelde çözdüğü için onu ölçmek üzere önce A'nın çözümü alınır, sonra yalnız B tarafı uygulanır)
    const y2 = createCrdtDoc({ clientId: 5 });
    A.applyUpdate(y2, A.encodeState(a.y), 'net');
    const d2 = new CadDocument();
    const b2 = bindDocument(d2, y2, { mode: 'join', fields: [] });
    const upd = (() => {
      const it = findUid(a.doc, uid);
      const before = A.stateVector(a.y);
      const e2 = structuredClone(it.e); e2.endPoint = P(3, 9);
      a.doc.commit('Sürükle 2', [{ id: it.id, before: structuredClone(it.e), after: e2 }]);
      return A.encodeState(a.y, before);
    })();
    const mark = cons.lastSolveInfo;
    assert.notEqual(mark, info, 'A yerelde çözdü');
    A.applyUpdate(y2, upd, 'net');
    assert.equal(cons.lastSolveInfo, mark, 'uzak adım çözücüyü çalıştırmadı');
    assert.deepEqual(findUid(d2, uid).e, findUid(a.doc, uid).e, 'sonuç veri olarak geldi');
    b2.destroy();
    for (const p of [a, b]) { p.r.destroy(); p.b.destroy(); }
  } finally { setGcsEnabled(true); }
});

// ------------------------------------------------------------------ kabul 2: başvurulan nesne silinir

test('başvurulan nesne silinince kısıt iki eşte de kalkar (eşzamanlı silme + kısıt ekleme)', () => {
  setGcsEnabled(false);
  try {
    const doc = new CadDocument();
    const [l1, l2] = doc.addEntities('Çizgiler', [line(0, 0, 10, 0), line(0, 5, 10, 8)]);
    const u1 = doc.items.get(l1).e.uid, u2 = doc.items.get(l2).e.uid;
    const s = session(doc);
    const [a, b] = s.peers;
    s.net.delay = true;
    a.doc.deleteIds('Sil', [findUid(a.doc, u2).id]); // A: ikinci çizgiyi siler
    b.doc.addConstraint({ type: 'PAR', a: { id: findUid(b.doc, u1).id }, b: { id: findUid(b.doc, u2).id } }); // B: aynı anda paralel kısıt
    s.net.deliver();
    // birleşim: çizgi silindi, CRDT'de başvurusu kopuk kısıt kaydı kaldı
    const orphanBefore = [a, b].map((p) => checkInvariants(p.doc, { A, crdtDoc: p.y }).repairs.filter((f) => f.kind === K.CONSTRAINT_ORPHAN).length);
    assert.deepEqual(orphanBefore, [1, 1], 'iki eş de kopuk kaydı görür');
    settle(s.net, s.clk);
    for (const p of [a, b]) {
      assert.equal(findUid(p.doc, u2), null, `${p.name}: çizgi silindi`);
      assert.equal(p.doc.constraints.length, 0, `${p.name}: kısıt yerel belgede yok`);
      assert.equal(A.size(A.root(p.y, 'constraints')), 0, `${p.name}: kısıt CRDT'de de yok`);
      assert.equal(checkInvariants(p.doc, { A, crdtDoc: p.y }).repairs.length, 0);
    }
    assertConverged([a, b]);
    assert.equal(totalRepairs([a, b]), 1, 'tek onarım');
    assert.equal(b.solves, 0);
    assert.equal(a.r.log()[0].kinds.join(), K.CONSTRAINT_ORPHAN);
    // sonraki yerel adımlar kaydı geri getirmez
    b.doc.addEntities('Çizgi', [line(20, 0, 30, 0)]);
    settle(s.net, s.clk);
    assert.equal(A.size(A.root(a.y, 'constraints')), 0);
    assertConverged([a, b]);
    for (const p of [a, b]) { p.r.destroy(); p.b.destroy(); }
  } finally { setGcsEnabled(true); }
});

test('grup üyesi eşzamanlı silinince CRDT üye listesi düzeltilir', async () => {
  const { createGroup } = await import('../src/groups.js');
  const doc = new CadDocument();
  const [l1] = doc.addEntities('Çizgiler', [line(0, 0, 10, 0), line(0, 5, 10, 5)]);
  const s = session(doc);
  const [a, b] = s.peers;
  const u1 = a.doc.items.get(l1).e.uid;
  const u2 = a.doc.items.get(a.doc.order[1]).e.uid;
  s.net.delay = true;
  a.doc.deleteIds('Sil', [findUid(a.doc, u2).id]);
  createGroup(b.doc, { name: 'G1', ids: [findUid(b.doc, u1).id, findUid(b.doc, u2).id] });
  s.net.deliver();
  const found = checkInvariants(a.doc, { A, crdtDoc: a.y }).repairs.filter((f) => f.kind === K.GROUP_ORPHAN).length;
  assert.equal(found, 1, 'CRDT grup kaydında silinmiş üye kaldı');
  settle(s.net, s.clk);
  for (const p of [a, b]) {
    const G = A.root(p.y, 'groups');
    for (const k of A.keys(G)) assert.deepEqual(A.getField(A.record(G, k), 'm'), [u1], `${p.name}: üye listesi`);
  }
  assert.equal(totalRepairs([a, b]), 1);
  assertConverged([a, b]);
  for (const p of [a, b]) { p.r.destroy(); p.b.destroy(); }
});

// ------------------------------------------------------------------ kabul 3: planegcs belirlenimcilik + yazar çözer

test('planegcs belirlenimcilik: aynı girdi aynı süreçte bit düzeyinde aynı sonucu verir mi (kayıt); yazar çözer zorunlu', async (t) => {
  setGcsEnabled(true);
  if (!(await loadGcs()) || !gcsReady()) { t.skip('PlaneGCS yüklenemedi'); return; }
  // eksik kısıtlı taslak: çözüm yolu (DogLeg) sayısal ayrıntıya duyarlıdır
  const make = () => new Map([
    [1, line(0, 0, 10.3, 0.7)], [2, line(10.1, 0.2, 13, 9)], [3, line(13.4, 9.2, 0.1, 7.9)],
  ]);
  const C = [
    { type: 'COIN', a: { id: 1, k: 'p1' }, b: { id: 2, k: 'p0' } }, { type: 'COIN', a: { id: 2, k: 'p1' }, b: { id: 3, k: 'p0' } },
    { type: 'PERP', a: { id: 1 }, b: { id: 2 } }, { type: 'LEN', a: { id: 3 }, value: 12.5 }, { type: 'LEN', a: { id: 1 }, value: 9.75 },
  ];
  const runs = [];
  for (let i = 0; i < 5; i++) { const ents = make(); solveCons(ents, C.map((c) => structuredClone(c))); runs.push(JSON.stringify([...ents])); }
  // girdi JSON gidiş-dönüşüyle (eşe aktarılmış veri gibi)
  { const ents = new Map(JSON.parse(JSON.stringify([...make()]))); solveCons(ents, structuredClone(C)); runs.push(JSON.stringify([...ents])); }
  const same = runs.every((r) => r === runs[0]);
  t.diagnostic(`PlaneGCS aynı süreçte ${runs.length} çözüm: ${same ? 'bit düzeyinde aynı' : 'FARKLI'} (motor: ${cons.lastSolveInfo?.engine})`);
  // Farklı makine / tarayıcı / WASM derlemesi arasında aynılık güvence altında değildir: bu yüzden çözücü yalnız yazan eşte ve
  // onarım kiracısında çalışır. Burada çözücüyü kasıtlı olarak her çağrıda farklı sonuç verecek biçimde bozup eşlerin yine aynı
  // duruma vardığını sınarız: kiracı olmayan eş çözseydi ayrışırdı.
  const { doc, uid } = lenDoc();
  let jitter = 0;
  const s = session(doc, { solveSpy: false });
  const [a, b] = s.peers;
  for (const p of [a, b]) {
    p.r.destroy();
    p.r = createRepairTenant({
      doc: p.doc, crdtDoc: p.y, binding: p.b, selfId: p.cid, peers: () => [1000, 1001], schedule: s.clk.schedule, cancel: s.clk.cancel,
      // "belirlenimci olmayan çözücü": her çağrı geometriye çağrıya özgü küçük bir kaydırma ekler
      solve: (d) => { p.solves++; const ch = d.solveConstraints(new Set()); jitter++; for (const c of ch) { c.after.startPoint.x += jitter * 1e-12; c.after.endPoint.x += jitter * 1e-12; } return ch; },
    });
  }
  s.net.delay = true;
  const itA = findUid(a.doc, uid);
  const moved = structuredClone(itA.e); moved.endPoint = P(12, 5);
  a.doc.commit('Sürükle', [{ id: itA.id, before: structuredClone(itA.e), after: moved }]);
  const c = b.doc.constraints[0]; c.value = 20;
  b.doc.commit('Kısıt değeri', b.doc.solveConstraints(new Set()), { undo() {}, redo() {} });
  s.net.deliver();
  // kimlik 1000 (A) kiracıdır; birleşim bozuksa onu A onarır
  settle(s.net, s.clk);
  assertConverged([a, b], 'belirlenimci olmayan çözücüyle');
  assert.equal(b.solves, 0, 'kiracı olmayan eş hiç çözmedi');
  assert.ok(a.solves <= 1);
  for (const p of [a, b]) { p.r.destroy(); p.b.destroy(); }
});

// ------------------------------------------------------------------ kiracı yokken devralma, çözülemeyen bulgu

test('kiracı yanıt vermezse sıradaki eş sırası kadar bekleyip üstlenir (yine tek onarım)', () => {
  setGcsEnabled(false);
  try {
    // canlı eş listesi ayrılmış bir kiracıyı (1) da içeriyor: A sıra 1, B sıra 2
    for (const ids of [[1000, 1001], [1001, 1000]]) {
      const { doc, uid } = lenDoc();
      const s = session(doc, { ids, peers: [1, 1000, 1001] });
      const [a, b] = s.peers;
      s.net.delay = true;
      const itA = findUid(a.doc, uid);
      const moved = structuredClone(itA.e); moved.endPoint = P(12, 5);
      a.doc.commit('Sürükle', [{ id: itA.id, before: structuredClone(itA.e), after: moved }]);
      const c = b.doc.constraints[0]; c.value = 20;
      b.doc.commit('Kısıt değeri', b.doc.solveConstraints(new Set()), { undo() {}, redo() {} });
      s.net.deliver();
      const violated = residual(a.doc) > RESIDUAL_TOL;
      s.clk.run(1000); // gecikme geçti, kimse sıra 0 değil
      assert.equal(totalRepairs([a, b]), 0, 'sıra 0 (ayrılmış) beklenir');
      if (violated) assert.deepEqual([a, b].map((p) => p.r.status().pending), [true, true]);
      settle(s.net, s.clk);
      assertConverged([a, b]);
      assert.ok(residual(a.doc) <= RESIDUAL_TOL);
      assert.equal(totalRepairs([a, b]), violated ? 1 : 0, 'sıra 1 üstlendi, sıra 2 onarımı görüp vazgeçti');
      const r1 = [a, b].find((p) => p.cid === 1000);
      if (violated) assert.equal(r1.r.stats.repairs, 1, 'sıra 1 (kimlik 1000) onardı');
      for (const p of [a, b]) { p.r.destroy(); p.b.destroy(); }
    }
  } finally { setGcsEnabled(true); }
});

test('çözülemeyen bulgu bir kez denenir; döngüye girilmez; bozulma kalkınca kayıt temizlenir', () => {
  setGcsEnabled(false);
  try {
    const doc = new CadDocument();
    const [id] = doc.addEntities('Çizgi', [line(0, 0, 10, 0)]);
    const s = session(doc);
    const [a, b] = s.peers;
    s.net.delay = true;
    // A uzunluk 10, B yatay uzaklık 30 ekler: ikisi birlikte sağlanamaz
    a.doc.addConstraint({ type: 'LEN', a: { id: findUid(a.doc, doc.items.get(id).e.uid).id }, value: 10 });
    b.doc.addConstraint({ type: 'DX', a: { id: findUid(b.doc, doc.items.get(id).e.uid).id, k: 'p0' }, b: { id: findUid(b.doc, doc.items.get(id).e.uid).id, k: 'p1' }, value: 30 });
    s.net.deliver();
    assert.equal(a.doc.constraints.length, 2);
    settle(s.net, s.clk);
    assertConverged([a, b]);
    const log = a.r.log();
    assert.equal(log.length, 1, 'tek deneme');
    assert.equal(log[0].ok, false, 'çözülemedi olarak işaretlendi');
    assert.equal(totalRepairs([a, b]), 0, 'kısmi çözüm commit edilmez (geometriye dokunulmaz)');
    assert.ok(a.solves + b.solves <= 1);
    assert.equal(b.solves, 0);
    // tekrar denetim onarmaz
    for (const p of [a, b]) assert.ok(['unsolved', 'logged'].includes(p.r.check({ full: true }).action));
    // kullanıcı DX kısıtını siler (yerel adım): bozulma kalkar, kiracı "çözülemedi" kaydını temizler
    const dx = a.doc.constraints.find((c) => c.type === 'DX');
    const all = a.doc.constraints.slice();
    a.doc.commit('Kısıt sil', [], { undo: () => { a.doc.constraints = all; }, redo: () => {} });
    a.doc.constraints = a.doc.constraints.filter((c) => c !== dx);
    a.doc.commit('Kısıt sil', a.doc.solveConstraints(new Set()), { undo() {}, redo() {} });
    settle(s.net, s.clk);
    assert.equal(b.doc.constraints.length, 1);
    a.r.check({ full: true });
    settle(s.net, s.clk);
    assert.equal(a.r.log().length, 0, 'çözülemedi kaydı temizlendi');
    assertConverged([a, b]);
    for (const p of [a, b]) { p.r.destroy(); p.b.destroy(); }
  } finally { setGcsEnabled(true); }
});

// ------------------------------------------------------------------ ilişkili nesneler

test('ilişkili ölçü: bağlı geometri ölçüden ayrı değişirse yeniden hesaplanır; nesne silinirse kopuk işaretlenir', () => {
  const doc = new CadDocument();
  const [L] = doc.addEntities('çizgi', [line(0, 0, 100, 0)]);
  const dim = { type: 'DIMENSION', _native: true, layer: '0', dimensionType: 1, rotationAngle: 0, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(100, 0), definitionPoint: P(50, -10), text: '' };
  const [D] = doc.addEntities('ölçü', [dim]);
  const a = associateDim(doc, doc.items.get(D).e, { exclude: new Set([D]) });
  assert.ok(a, 'ölçü bağlandı');
  doc.modifyIds('bağla', [D], (e) => { e._dassoc = a; });
  assert.equal(checkInvariants(doc).repairs.length, 0, 'tutarlı');
  // uzak eşten gelmiş gibi: çizgi ölçü kancası çalışmadan taşınır
  const it = doc.items.get(L);
  const moved = structuredClone(it.e); moved.startPoint = P(10, 20); moved.endPoint = P(110, 20);
  doc.commit('uzak', [{ id: L, before: structuredClone(it.e), after: moved }], null, { remote: true });
  const res = checkInvariants(doc, { scope: new Set([it.e.uid]) });
  assert.deepEqual(res.repairs.map((f) => f.kind), [K.DIM_ASSOC]);
  const plan = planRepair(doc, res.repairs);
  assert.equal(plan.changes.length, 1);
  assert.deepEqual([plan.changes[0].after.subDefinitionPoint1.x, plan.changes[0].after.subDefinitionPoint1.y], [10, 20]);
  doc.commit('onar', plan.changes);
  assert.equal(checkInvariants(doc).repairs.length, 0);
  // kapsam dışı: başka nesneye dokunan uzak adım ölçüyü denetletmez
  assert.equal(checkInvariants(doc, { scope: new Set(['başka']) }).repairs.length, 0);
  // çizgi silinir → ölçü kopuk
  doc.commit('uzak sil', [{ id: L, before: structuredClone(doc.items.get(L).e), after: null }], null, { remote: true });
  const r2 = checkInvariants(doc);
  assert.deepEqual(r2.repairs.map((f) => f.kind), [K.DIM_ASSOC]);
  const p2 = planRepair(doc, r2.repairs);
  assert.ok(p2.changes[0].after._dassoc.r.every((r) => !r || r.k === 1), 'kopuk işaretli');
});

test('ilişkili tarama: sınır nesnesi başka eşte silinince ilişki kaldırılır (tarama yerinde kalır)', () => {
  const doc = new CadDocument();
  const [H] = doc.addEntities('tarama', [{ type: 'HATCH', layer: '0', patternName: 'SOLID', boundaryPaths: [], associativity: 1, _hassoc: { o: ['00000000-0000-4000-8000-000000000001'] } }]);
  const res = checkInvariants(doc);
  assert.deepEqual(res.repairs.map((f) => f.kind), [K.HATCH_ASSOC]);
  const plan = planRepair(doc, res.repairs);
  assert.equal(plan.changes[0].id, H);
  assert.equal(plan.changes[0].after._hassoc, undefined);
  assert.equal(plan.changes[0].after.associativity, 0);
});

// ------------------------------------------------------------------ hesap tutarlılığı (yalnız uyarı)

test('hesap tutarlılığı: aynı numaralı devre / aynı adlı pano yalnız uyarı (onarım yok, bir kez bildirilir)', () => {
  const panels = { list: [
    { name: 'TP-1', circuits: [{ no: '1' }, { no: '2' }, { no: '2' }] },
    { name: 'TP-1', circuits: [] },
  ] };
  const res = checkInvariants(new CadDocument(), { project: { panels } });
  assert.equal(res.repairs.length, 0);
  assert.deepEqual(res.warnings.map((w) => w.kind).sort(), [K.CIRCUIT_DUPLICATE, K.PANEL_DUPLICATE]);
  assert.ok(res.warnings.every((w) => typeof w.msg === 'string' && w.msg.includes('TP-1')));
  // kiracıda: uyarı dinleyicisi bir kez
  const warns = [];
  const y = createCrdtDoc({ clientId: 7 });
  const doc = new CadDocument();
  const b = bindDocument(doc, y, { mode: 'publish', fields: [] });
  const clk = clock();
  const r = createRepairTenant({ doc, crdtDoc: y, binding: b, selfId: 7, peers: () => [7], schedule: clk.schedule, cancel: clk.cancel, project: () => ({ panels }), onWarn: (w) => warns.push(...w) });
  r.check(); r.check();
  assert.equal(warns.length, 2, 'iki uyarı, tekrar bildirilmez');
  assert.equal(r.stats.repairs, 0);
  r.destroy(); b.destroy();
});

// ------------------------------------------------------------------ eklenti denetçisi, imza, geri al

test('registerInvariant: eklenti denetçisi uyarı ve onarım verebilir; imza belirlenimci', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('Çizgi', [line(0, 0, 10, 0)]);
  const off = registerInvariant({
    key: 'test-renk', severity: 'repair',
    check: ({ doc: d }) => [...d.items.values()].filter((it) => it.e.type === 'LINE' && it.e.colorIndex == null).map((it) => ({ key: it.e.uid, uids: [it.e.uid], msg: 'renk yok' })),
    repair: (ctx, f) => { const it = [...doc.items.values()].find((x) => x.e.uid === f.key); return [{ id: it.id, after: { ...it.e, colorIndex: 3 } }]; },
  });
  try {
    assert.throws(() => registerInvariant({ key: 'test-renk', check: () => [] }), /zaten/);
    assert.throws(() => registerInvariant({ key: '' }), TypeError);
    const r1 = checkInvariants(doc), r2 = checkInvariants(doc);
    assert.equal(r1.repairs.length, 1);
    assert.equal(r1.sig, r2.sig);
    assert.equal(r1.sig, findingsSig(r1.repairs));
    const plan = planRepair(doc, r1.repairs);
    assert.equal(plan.changes[0].id, id);
    assert.equal(plan.changes[0].after.colorIndex, 3);
  } finally { off(); }
  assert.equal(checkInvariants(doc).repairs.length, 0, 'kayıt kaldırıldı');
});

test('onarım commit\'i geri al yığınına girmez, yinele yığını korunur, işlem günlüğü etiketi', () => {
  setGcsEnabled(false);
  try {
    const { doc, id } = lenDoc();
    const y = createCrdtDoc({ clientId: 3 });
    const b = bindDocument(doc, y, { mode: 'publish', fields: [] });
    const clk = clock();
    const r = createRepairTenant({ doc, crdtDoc: y, binding: b, selfId: 3, peers: () => [3], schedule: clk.schedule, cancel: clk.cancel });
    doc.addEntities('x', [line(50, 50, 60, 50)]);
    doc.undo(); // yinele yığınında bir adım
    const undoN = doc.undoStack.length, redoN = doc.redoStack.length;
    assert.equal(redoN, 1);
    // birleşmeden gelmiş gibi bozuk durum (uzak adım: çözülmez)
    const it = doc.items.get(id);
    const bad = structuredClone(it.e); bad.endPoint = P(30, 0);
    const labels = [];
    const off = registerCommitHook(({ doc: d, kind, op }) => { if (d === doc) labels.push([kind, op.label]); });
    doc.commit('uzak', [{ id, before: structuredClone(it.e), after: bad }], null, { remote: true });
    clk.run();
    off();
    assert.equal(r.stats.repairs, 1);
    assert.ok(residual(doc) <= RESIDUAL_TOL);
    assert.equal(doc.undoStack.length, undoN, 'geri al yığını değişmedi');
    assert.equal(doc.redoStack.length, redoN, 'yinele yığını korundu');
    assert.deepEqual(labels.at(-1), ['commit', 'Ortak çalışma onarımı']);
    assert.ok(A.size(A.root(y, REPAIR_ROOT)) === 1);
    r.destroy(); b.destroy();
  } finally { setGcsEnabled(true); }
});

test('denetim belgeyi değiştirmez ve çözücü çalıştırmaz', () => {
  setGcsEnabled(false);
  try {
    const { doc, id } = lenDoc();
    const it = doc.items.get(id);
    const bad = structuredClone(it.e); bad.endPoint = P(30, 0);
    doc.commit('uzak', [{ id, before: structuredClone(it.e), after: bad }], null, { remote: true });
    const before = JSON.stringify(doc.toNative());
    const mark = cons.lastSolveInfo;
    const res = checkInvariants(doc);
    assert.equal(res.repairs[0].kind, K.CONSTRAINT_RESIDUAL);
    assert.ok(res.repairs[0].residual > 1);
    assert.equal(JSON.stringify(doc.toNative()), before);
    assert.equal(cons.lastSolveInfo, mark, 'çözücü çağrılmadı');
  } finally { setGcsEnabled(true); }
});
