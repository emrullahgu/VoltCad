// collab-undo (Dalga 4C): çok kullanıcılı seçici geri al / yinele (src/collab/undo.js).
// Kabul (plan §3.5): A taşır, B renk değiştirir, A geri alır → konum geri döner, renk B'de kalır; A ve B aynı nesneyi
// taşır, A geri alır → geri alma atlanır ve bildirim çıkar; silmenin geri alınması UID'yi korur; oturum dışında tek
// kullanıcı davranışı birebir aynıdır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument, newItemId } from '../src/document.js';
import { undoBegin, undoEnd } from '../src/undomem.js';
import { crdt as A, createCrdtDoc } from '../src/collab/crdt-adapter.js';
import { canonicalVcad } from '../src/collab/model.js';
import { bindDocument, compareDocToCrdt } from '../src/collab/binding.js';
import { installCollabUndo, isCollabUndoInstalled, planStep, netEffect, changedGroups, groupOfKey, withGroups, noticeText, CONFLICT } from '../src/collab/undo.js';
import { canonicalJson } from '../src/plugin-host.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const line = (x, y, extra = {}) => ({ type: 'LINE', layer: '0', startPoint: { x, y, z: 0 }, endPoint: { x: x + 10, y, z: 0 }, ...extra });

function network() {
  const peers = [], queue = [];
  const net = {
    peers, queue, sent: 0, delay: false,
    add(p) {
      peers.push(p);
      A.onUpdate(p.y, (u, origin) => {
        if (origin === 'net') return;
        net.sent++;
        for (const q of peers) if (q !== p) { if (net.delay) queue.push([q, u]); else A.applyUpdate(q.y, u, 'net'); }
      });
    },
    deliver(rnd = null) {
      while (queue.length) { const i = rnd ? Math.floor(rnd() * queue.length) : 0; const [q, u] = queue.splice(i, 1)[0]; A.applyUpdate(q.y, u, 'net'); }
    },
  };
  return net;
}

/** A oturumu açar, diğerleri katılır; her eşte seçici geri alma kurulur, bildirimler p.notices'e düşer */
function session(n = 2, { fields = [] } = {}) {
  const net = network();
  const out = [];
  for (let i = 0; i < n; i++) {
    const doc = new CadDocument();
    const y = createCrdtDoc({ clientId: 2000 + i });
    if (i > 0) A.applyUpdate(y, A.encodeState(out[0].y), 'net');
    const p = { doc, y, name: String.fromCharCode(65 + i), notices: [] };
    p.b = bindDocument(doc, y, { mode: i === 0 ? 'publish' : 'join', fields, peer: p.name, remotePeer: 'peer' });
    p.u = installCollabUndo(doc, { fields, onNotice: (x) => p.notices.push(x) });
    net.add(p);
    out.push(p);
  }
  return { net, peers: out };
}

const findUid = (doc, uid) => { for (const [id, it] of doc.items) if (it.e.uid === uid) return { id, e: it.e }; return null; };
function docDigest(doc) {
  const v = canonicalVcad(doc.toNative());
  delete v.docExt;
  return canonicalJson(v);
}
function assertConverged(peers, msg = '') {
  const d0 = docDigest(peers[0].doc);
  for (const p of peers) {
    assert.equal(docDigest(p.doc), d0, `${msg} belge ${p.name} farklı`);
    const cmp = compareDocToCrdt(p.doc, p.y);
    assert.ok(cmp.equal, `${msg} ${p.name}: belge ↔ CRDT farkı: ${cmp.diff.join(', ')}`);
    assert.equal(p.b.stats.echoWrites, 0);
    assert.ok(p.doc.undoStack.every((s) => !s.remote) && p.doc.redoStack.every((s) => !s.remote), 'yığınlarda yalnız yerel adımlar');
  }
}
/** A'da bir LINE ekler; [uid, A'daki id, B'deki id] */
function seedLine(a, b, extra = {}) {
  const [id] = a.doc.addEntities('Çizgi', [line(0, 0, extra)]);
  const uid = a.doc.items.get(id).e.uid;
  return [uid, id, findUid(b.doc, uid).id];
}

// ------------------------------------------------------------------ kabul ölçütleri

test('kabul 1: A taşır, B renk değiştirir, A geri alır → konum geri döner, renk B\'de kalır', () => {
  const { peers: [a, b] } = session(2);
  const [uid, idA, idB] = seedLine(a, b);
  a.doc.transformIds('Taşı', [idA], [1, 0, 0, 1, 5, 7]);
  b.doc.modifyIds('Renk', [idB], (e) => { e.colorIndex = 3; });
  assert.equal(a.doc.items.get(idA).e.colorIndex, 3);
  const label = a.doc.undo();
  assert.equal(label, 'Taşı');
  for (const p of [a, b]) {
    const e = findUid(p.doc, uid).e;
    assert.equal(e.startPoint.x, 0, `${p.name}: konum geri döndü`);
    assert.equal(e.startPoint.y, 0);
    assert.equal(e.colorIndex, 3, `${p.name}: B'nin rengi kaldı`);
  }
  assert.equal(a.notices.length, 0, 'çatışma yok, bildirim yok');
  assert.equal(a.u.stats.selective, 1);
  assert.equal(b.doc.undoStack.length, 1, 'B\'nin yığınında yalnız kendi renk adımı');
  assertConverged([a, b]);

  // yineleme de seçici: B rengi yeniden değiştirir, A yineler → konum ileri gider, B'nin son rengi kalır
  b.doc.modifyIds('Renk', [idB], (e) => { e.colorIndex = 5; });
  assert.equal(a.doc.redo(), 'Taşı');
  for (const p of [a, b]) {
    const e = findUid(p.doc, uid).e;
    assert.equal(e.startPoint.x, 5);
    assert.equal(e.startPoint.y, 7);
    assert.equal(e.colorIndex, 5);
  }
  assertConverged([a, b]);

  // B kendi renk adımını geri alır: A'nın taşıması korunur
  b.doc.undo();
  const e = findUid(a.doc, uid).e;
  assert.equal(e.colorIndex, 3, 'B\'nin son adımı geri alındı (5 → 3)');
  assert.equal(e.startPoint.x, 5, 'A\'nın konumu korundu');
  assertConverged([a, b]);
});

test('kabul 2: A ve B aynı nesneyi taşır, A geri alır → geri alma atlanır ve bildirim çıkar', () => {
  const { peers: [a, b] } = session(2);
  const [uid, idA, idB] = seedLine(a, b);
  a.doc.transformIds('Taşı', [idA], [1, 0, 0, 1, 5, 0]);
  b.doc.transformIds('Taşı', [idB], [1, 0, 0, 1, 0, 9]);
  const before = docDigest(a.doc);
  const stackLen = a.doc.undoStack.length;
  const r = a.doc.undo();
  assert.match(r, /Taşı/);
  assert.notEqual(r, 'Taşı', 'atlanan adımın dönüşü ayırt edilir');
  assert.equal(docDigest(a.doc), before, 'çizim değişmedi');
  assert.equal(findUid(b.doc, uid).e.startPoint.y, 9, 'B\'nin taşıması kaldı');
  assert.equal(findUid(b.doc, uid).e.startPoint.x, 5);
  assert.equal(a.doc.undoStack.length, stackLen - 1, 'atlanan adım yığından çıktı');
  assert.equal(a.doc.redoStack.length, 0, 'atlanan adım yinelenmez');
  assert.equal(a.notices.length, 1);
  const n = a.notices[0];
  assert.equal(n.kind, 'skipped');
  assert.equal(n.dir, 'undo');
  assert.equal(n.label, 'Taşı');
  assert.deepEqual(n.conflicts, [{ uid, reason: CONFLICT.MODIFIED }]);
  assert.match(n.text, /Geri alma atlandı: Taşı/);
  assert.equal(a.u.stats.skipped, 1);
  // sonraki U bir önceki adıma (ekleme) geçer; B nesneyi değiştirdiği için o da atlanır (B'nin işi silinmez)
  a.doc.undo();
  assert.ok(findUid(a.doc, uid), 'B\'nin taşıdığı nesne silinmedi');
  assert.equal(a.notices.length, 2);
  assertConverged([a, b]);
});

test('kabul 3: silmenin geri alınması UID\'yi (ve çizim sırasını) korur — her iki eşte', () => {
  const { peers: [a, b] } = session(2);
  const ids = a.doc.addEntities('Çizgiler', [line(0, 0), line(0, 10), line(0, 20)]);
  const uids = ids.map((id) => a.doc.items.get(id).e.uid);
  const orderBefore = a.doc.order.map((id) => a.doc.items.get(id).e.uid);
  a.doc.deleteIds('Sil', [ids[1]]);
  assert.equal(findUid(b.doc, uids[1]), null);
  // B arada başka bir nesneyi değiştirir (adımı "tam" olmaktan çıkarmaz ama eşte trafik oluşturur)
  b.doc.modifyIds('Renk', [findUid(b.doc, uids[0]).id], (e) => { e.colorIndex = 2; });
  a.doc.undo();
  for (const p of [a, b]) {
    const it = findUid(p.doc, uids[1]);
    assert.ok(it, `${p.name}: geri geldi`);
    assert.equal(it.e.uid, uids[1], `${p.name}: aynı UID`);
    assert.deepEqual(p.doc.order.map((id) => p.doc.items.get(id).e.uid), orderBefore, `${p.name}: çizim sırası korundu`);
  }
  assert.equal(findUid(a.doc, uids[0]).e.colorIndex, 2);
  assertConverged([a, b]);
});

test('kabul 3b: silinen nesneye B dokunmuşken (taşıma sonrası) seçici silme geri alması UID korur', () => {
  const { peers: [a, b] } = session(2);
  const [uid, idA, idB] = seedLine(a, b);
  b.doc.modifyIds('Renk', [idB], (e) => { e.colorIndex = 4; });
  const otherIds = a.doc.addEntities('Diğer', [line(50, 50)]);
  a.doc.deleteIds('Sil', [idA, otherIds[0]]);
  // B silinen nesneyi yeniden oluşturamaz; ama başka bir nesneyi taşır → adım "tam" değil (seçici yol)
  const [idX] = b.doc.addEntities('B ekle', [line(90, 90)]);
  b.doc.transformIds('Taşı', [idX], [1, 0, 0, 1, 1, 1]);
  a.doc.undo();
  const it = findUid(b.doc, uid);
  assert.ok(it);
  assert.equal(it.e.colorIndex, 4, 'silinmeden önceki (B\'nin rengini taşıyan) hâl döner');
  assertConverged([a, b]);
});

test('kabul 4: oturum dışında tek kullanıcı davranışı birebir aynıdır (kurulu / kurulmamış / kaldırılmış)', () => {
  const run = (mode) => {
    const R = rng(4242);
    const doc = new CadDocument();
    let h = null;
    if (mode !== 'plain') h = installCollabUndo(doc);
    const labels = [];
    for (let i = 0; i < 400; i++) {
      const ids = [...doc.items.keys()];
      const pick = () => ids[Math.floor(R() * ids.length)];
      const r = R();
      if (r < 0.2 || ids.length < 3) doc.addEntities('ekle', [line(Math.round(R() * 100), Math.round(R() * 100))]);
      else if (r < 0.35) doc.transformIds('taşı', [pick()], [1, 0, 0, 1, 3, -2]);
      else if (r < 0.45) doc.modifyIds('renk', [pick()], (e) => { e.colorIndex = 1 + Math.floor(R() * 7); });
      else if (r < 0.55) doc.deleteIds('sil', [pick(), pick()]);
      else if (r < 0.62) { const id = pick(), e = doc.items.get(id).e; doc.commit('değiştir', [{ id, before: structuredClone(e), after: null }, { id: newItemId(), before: null, after: { type: 'CIRCLE', layer: '0', uid: e.uid, center: { x: 1, y: 2, z: 0 }, radius: 3 } }]); }
      else if (r < 0.66) { undoBegin(doc, 'grup'); doc.addEntities('g1', [line(1, 1)]); doc.transformIds('g2', [pick()], [1, 0, 0, 1, 1, 1]); undoEnd(doc); }
      else if (r < 0.85) labels.push(doc.undo());
      else labels.push(doc.redo());
      if (mode === 'toggle' && i === 200) { h.uninstall(); assert.ok(!isCollabUndoInstalled(doc)); assert.ok(!Object.hasOwn(doc, 'undo')); h = installCollabUndo(doc); }
    }
    const order = doc.order.map((id) => doc.items.get(id).e);
    return { labels, state: canonicalJson(order), undo: doc.undoStack.map((o) => o.label), redo: doc.redoStack.map((o) => o.label), stats: h?.stats };
  };
  const plain = run('plain'), inst = run('installed'), tog = run('toggle');
  // nesne kimlikleri (newItemId) her koşuda farklıdır: UID'ler uid.js ile rastgeledir → karşılaştırma uid'siz yapılır
  const strip = (s) => s.state.replace(/"uid":"[^"]*"/g, '"uid":"*"');
  assert.deepEqual(inst.labels, plain.labels);
  assert.equal(strip(inst), strip(plain));
  assert.deepEqual(inst.undo, plain.undo);
  assert.deepEqual(inst.redo, plain.redo);
  assert.equal(strip(tog), strip(plain));
  assert.equal(inst.stats.selective + inst.stats.skipped, 0, 'tek kullanıcıda her adım özgün yoldan (exact)');
  assert.ok(inst.stats.exact > 50);
});

test('kurulu ama dokunulmamış adımda özgün adım nesnesi kullanılır (exact yol)', () => {
  const { peers: [a, b] } = session(2);
  const [, idA] = seedLine(a, b);
  a.doc.transformIds('Taşı', [idA], [1, 0, 0, 1, 2, 2]);
  const op = a.doc.undoStack.at(-1);
  a.doc.undo();
  assert.equal(a.doc.redoStack.at(-1), op, 'aynı adım nesnesi yineleme yığınında');
  assert.equal(a.u.stats.exact, 1);
  a.doc.redo();
  assert.equal(a.doc.undoStack.at(-1), op);
  assertConverged([a, b]);
});

// ------------------------------------------------------------------ ayrıntılar

test('kısmi: A iki nesneyi taşır, B birini taşır → A\'nın geri alması yalnız diğerini döndürür, bildirim "partial"', () => {
  const { peers: [a, b] } = session(2);
  const ids = a.doc.addEntities('Çizgiler', [line(0, 0), line(0, 10)]);
  const [u1, u2] = ids.map((id) => a.doc.items.get(id).e.uid);
  a.doc.transformIds('Taşı', ids, [1, 0, 0, 1, 5, 0]);
  b.doc.transformIds('B taşı', [findUid(b.doc, u2).id], [1, 0, 0, 1, 0, 3]);
  assert.equal(a.doc.undo(), 'Taşı');
  assert.equal(findUid(a.doc, u1).e.startPoint.x, 0, 'çatışmasız nesne geri döndü');
  assert.equal(findUid(a.doc, u2).e.startPoint.x, 5, 'çatışan nesne olduğu gibi');
  assert.equal(findUid(a.doc, u2).e.startPoint.y, 13);
  assert.equal(a.notices.length, 1);
  assert.equal(a.notices[0].kind, 'partial');
  assert.deepEqual(a.notices[0].conflicts.map((c) => c.uid), [u2]);
  assert.match(a.notices[0].text, /Kısmen geri alındı/);
  assert.equal(a.u.stats.partial, 1);
  // yineleme yalnız uygulanan kısmı yineler
  a.doc.redo();
  assert.equal(findUid(a.doc, u1).e.startPoint.x, 5);
  assert.equal(findUid(a.doc, u2).e.startPoint.y, 13);
  assertConverged([a, b]);
});

test('yinelemede çatışma: A taşır, geri alır, B taşır, A yineler → yineleme atlanır', () => {
  const { peers: [a, b] } = session(2);
  const [uid, idA, idB] = seedLine(a, b);
  a.doc.transformIds('Taşı', [idA], [1, 0, 0, 1, 5, 0]);
  a.doc.undo();
  b.doc.transformIds('B taşı', [idB], [1, 0, 0, 1, 0, 4]);
  a.doc.redo();
  assert.equal(findUid(a.doc, uid).e.startPoint.y, 4);
  assert.equal(findUid(a.doc, uid).e.startPoint.x, 0);
  assert.equal(a.notices.at(-1).kind, 'skipped');
  assert.equal(a.notices.at(-1).dir, 'redo');
  assert.match(a.notices.at(-1).text, /Yineleme atlandı/);
  assert.equal(a.doc.redoStack.length, 0);
  assertConverged([a, b]);
});

test('B silince A\'nın değiştirme geri alması atlanır (neden: deleted); A\'nın eklemesinin geri alınması iş yapmaz', () => {
  const { peers: [a, b] } = session(2);
  const [uid, idA, idB] = seedLine(a, b);
  a.doc.transformIds('Taşı', [idA], [1, 0, 0, 1, 5, 0]);
  b.doc.deleteIds('B sil', [idB]);
  a.doc.undo();
  assert.deepEqual(a.notices.at(-1).conflicts, [{ uid, reason: CONFLICT.DELETED }]);
  assert.equal(findUid(a.doc, uid), null, 'silinen nesne geri gelmez');
  const n = a.notices.length;
  a.doc.undo(); // ekleme adımı: nesne zaten yok → çatışma değil
  assert.equal(a.notices.length, n);
  assert.equal(a.doc.redoStack.length, 1);
  assertConverged([a, b]);
});

test('geri getirilecek UID başka eşte yeniden oluşmuşsa çatışma (exists), UID tekil kalır', () => {
  const doc = new CadDocument();
  const notices = [];
  installCollabUndo(doc, { onNotice: (x) => notices.push(x) });
  const [id] = doc.addEntities('Çizgi', [line(0, 0)]);
  const e = structuredClone(doc.items.get(id).e);
  doc.deleteIds('Sil', [id]);
  // uzak eş aynı UID'li nesneyi (ör. kendi geri almasıyla) geri getirdi
  doc.commit('uzak', [{ id: newItemId(), before: null, after: { ...e, colorIndex: 6 } }], null, { remote: true });
  doc.undo();
  assert.equal([...doc.items.values()].filter((it) => it.e.uid === e.uid).length, 1);
  assert.equal(notices.at(-1).conflicts[0].reason, CONFLICT.EXISTS);
});

test('alan grubu: kayıtlı eklenti alanı (f:_circuit) ayrı gruptur — A geometri, B devre alanı değiştirir', () => {
  const fields = [{ key: '_circuit', scope: 'entity' }];
  const { peers: [a, b] } = session(2, { fields });
  const [uid, idA, idB] = seedLine(a, b, { _circuit: 'C1' });
  a.doc.transformIds('Taşı', [idA], [1, 0, 0, 1, 5, 0]);
  b.doc.modifyIds('Devre', [idB], (e) => { e._circuit = 'C2'; });
  a.doc.undo();
  const e = findUid(b.doc, uid).e;
  assert.equal(e.startPoint.x, 0);
  assert.equal(e._circuit, 'C2', 'B\'nin eklenti alanı korundu');
  assert.equal(a.notices.length, 0);
  assertConverged([a, b]);
});

test('aynı grup içindeki farklı özellik (ör. A katman, B renk: ikisi de görünüm grubu) çatışma sayılır', () => {
  const { peers: [a, b] } = session(2);
  const [uid, idA, idB] = seedLine(a, b);
  a.doc.modifyIds('Katman', [idA], (e) => { e.layer = 'L1'; });
  b.doc.modifyIds('Renk', [idB], (e) => { e.colorIndex = 2; });
  a.doc.undo();
  assert.equal(a.notices.at(-1)?.kind, 'skipped', 'CRDT\'de de görünüm grubu tek birimdir (son yazan kazanır)');
  assert.equal(findUid(a.doc, uid).e.layer, 'L1');
  assertConverged([a, b]);
});

test('UID devreden adım (TRIM/PEDIT benzeri) seçici geri alınır; B\'nin görünüm değişikliği kalır', () => {
  const { peers: [a, b] } = session(2);
  const [uid, idA, idB] = seedLine(a, b);
  const e = structuredClone(a.doc.items.get(idA).e);
  a.doc.commit('PEDIT', [{ id: idA, before: e, after: null }, { id: newItemId(), before: null, after: { type: 'LWPOLYLINE', layer: '0', uid, vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }], shape: false } }]);
  b.doc.modifyIds('Renk', [findUid(b.doc, uid).id], (x) => { x.colorIndex = 1; });
  a.doc.undo();
  for (const p of [a, b]) {
    const x = findUid(p.doc, uid).e;
    assert.equal(x.type, 'LINE', `${p.name}: tür geri döndü`);
    assert.equal(x.colorIndex, 1, `${p.name}: B'nin rengi kaldı`);
    assert.equal(x.uid, uid);
  }
  assert.equal(a.doc.items.size, 1);
  assertConverged([a, b]);
});

test('birleşik adım (UNDO BEgin/End) seçici geri alınır, alt adım kancaları çalışır', () => {
  const { peers: [a, b] } = session(2);
  const [uid, idA, idB] = seedLine(a, b);
  let hookUndo = 0, hookRedo = 0;
  undoBegin(a.doc, 'grup');
  a.doc.transformIds('Taşı', [idA], [1, 0, 0, 1, 5, 0]);
  const [idN] = a.doc.addEntities('Ekle', [line(30, 30)]);
  a.doc.commit('kanca', [], { undo: () => hookUndo++, redo: () => hookRedo++ });
  undoEnd(a.doc);
  const uN = a.doc.items.get(idN).e.uid;
  assert.ok(a.doc.undoStack.at(-1).ops, 'birleşik adım');
  b.doc.modifyIds('Renk', [idB], (x) => { x.colorIndex = 6; });
  a.doc.undo();
  assert.equal(findUid(a.doc, uid).e.startPoint.x, 0);
  assert.equal(findUid(a.doc, uid).e.colorIndex, 6);
  assert.equal(findUid(a.doc, uN), null, 'gruptaki ekleme geri alındı');
  assert.equal(hookUndo, 1);
  a.doc.redo();
  assert.equal(findUid(a.doc, uid).e.startPoint.x, 5);
  assert.ok(findUid(b.doc, uN), 'ekleme aynı UID ile yinelendi');
  assert.equal(hookRedo, 1);
  assertConverged([a, b]);
});

test('U sayı / Back döngüleri atlanan adımda durmaz (dönüş null değil)', () => {
  const { peers: [a, b] } = session(2);
  const [, idA, idB] = seedLine(a, b);
  a.doc.transformIds('Taşı', [idA], [1, 0, 0, 1, 5, 0]);
  b.doc.transformIds('B', [idB], [1, 0, 0, 1, 0, 1]);
  const r = a.doc.undo();
  assert.ok(r != null);
  assert.equal(a.doc.undo() != null, true);
  assert.equal(a.doc.undo(), null, 'yığın boş');
});

test('uninstall özgün yöntemlere döner; ikinci kurulum aynı tutamacı verir', () => {
  const doc = new CadDocument();
  const h1 = installCollabUndo(doc), h2 = installCollabUndo(doc);
  assert.equal(h1, h2);
  assert.ok(Object.hasOwn(doc, 'undo'));
  h1.uninstall();
  assert.equal(doc.undo, CadDocument.prototype.undo);
  assert.equal(doc.redo, CadDocument.prototype.redo);
  assert.ok(!isCollabUndoInstalled(doc));
});

test('3 eş fuzz: seçici geri al/yinele ile karışık teslim sonunda yakınsama, yalnız yerel adımlar', () => {
  const R = rng(Number(process.env.COLLAB_UNDO_SEED) || 20261221);
  const { net, peers } = session(3);
  peers[0].doc.addEntities('başlangıç', Array.from({ length: 6 }, (_, i) => line(i * 15, 0)));
  net.delay = true;
  const pick = (arr) => arr[Math.floor(R() * arr.length)];
  for (let i = 0; i < 600; i++) {
    const p = pick(peers), d = p.doc;
    const ids = [...d.items.keys()];
    const r = R();
    try {
      if (r < 0.18 || ids.length < 3) d.addEntities('ekle', [line(Math.round(R() * 100), Math.round(R() * 100))]);
      else if (r < 0.34) d.transformIds('taşı', [pick(ids)], [1, 0, 0, 1, Math.round(R() * 10 - 5), 2]);
      else if (r < 0.46) d.modifyIds('renk', [pick(ids)], (e) => { e.colorIndex = 1 + Math.floor(R() * 7); });
      else if (r < 0.54) d.deleteIds('sil', [pick(ids)]);
      else if (r < 0.74) d.undo();
      else if (r < 0.86) d.redo();
      else net.deliver(R);
    } catch (err) { assert.fail(`işlem ${i}: ${err.stack}`); }
    // geri al ve yinele yığınları hiçbir zaman uzak adım taşımaz
    assert.ok(d.undoStack.every((s) => !s.remote) && d.redoStack.every((s) => !s.remote));
  }
  net.deliver(R);
  assertConverged(peers, 'fuzz');
  const tot = peers.reduce((acc, p) => ({ sel: acc.sel + p.u.stats.selective, skip: acc.skip + p.u.stats.skipped }), { sel: 0, skip: 0 });
  assert.ok(tot.sel > 0, 'seçici yol çalıştı');
});

// ------------------------------------------------------------------ saf yardımcılar

test('groupOfKey / changedGroups / withGroups model.js gruplarıyla aynı', () => {
  assert.equal(groupOfKey('uid'), null);
  assert.equal(groupOfKey('type'), 'g');
  assert.equal(groupOfKey('startPoint'), 'g');
  assert.equal(groupOfKey('colorIndex'), 's');
  assert.equal(groupOfKey('layer'), 's');
  assert.equal(groupOfKey('text'), 'x');
  assert.equal(groupOfKey('_circuit', new Set(['_circuit'])), 'f:_circuit');
  assert.equal(groupOfKey('_circuit'), 'g', 'kayıtsız alan geometriyle birlikte');
  const a = line(0, 0), b = { ...line(5, 0), colorIndex: 2 };
  assert.deepEqual([...changedGroups(a, b)].sort(), ['g', 's']);
  const w = withGroups({ ...b, uid: 'U' }, a, new Set(['g']));
  assert.equal(w.startPoint.x, 0);
  assert.equal(w.colorIndex, 2);
  assert.equal(w.uid, 'U');
});

test('netEffect: aynı öğe adımda iki kez değişirse ilk önce / son sonra; etkisiz değişiklik düşer', () => {
  const e0 = { uid: 'u1', ...line(0, 0) }, e1 = { uid: 'u1', ...line(1, 0) }, e2 = { uid: 'u1', ...line(2, 0) };
  const net = netEffect({ changes: [{ id: 1, before: e0, after: e1 }, { id: 1, before: e1, after: e2 }] });
  assert.equal(net.length, 1);
  assert.equal(net[0].before.startPoint.x, 0);
  assert.equal(net[0].after.startPoint.x, 2);
  assert.equal(netEffect({ changes: [{ id: 1, before: e0, after: e1 }, { id: 1, before: e1, after: e0 }] }).length, 0);
});

test('planStep belgeyi değiştirmez', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('x', [line(0, 0)]);
  doc.transformIds('Taşı', [id], [1, 0, 0, 1, 1, 0]);
  doc.commit('uzak', [{ id, before: structuredClone(doc.items.get(id).e), after: { ...structuredClone(doc.items.get(id).e), colorIndex: 2 } }], null, { remote: true });
  const snap = canonicalJson(doc.items.get(id).e);
  const plan = planStep(doc, doc.undoStack.at(-1), 'undo', { fields: [] });
  assert.equal(plan.exact, false);
  assert.equal(plan.applied, 1);
  assert.equal(canonicalJson(doc.items.get(id).e), snap);
  assert.equal(doc.undoStack.length, 2);
});

test('noticeText çoğul ve yön', () => {
  assert.match(noticeText({ kind: 'skipped', dir: 'undo', label: 'Taşı', conflicts: [{}, {}] }), /Geri alma atlandı: Taşı — 2 nesne/);
  assert.match(noticeText({ kind: 'partial', dir: 'redo', label: 'X', conflicts: [{}] }), /Kısmen yinelendi: X/);
});
