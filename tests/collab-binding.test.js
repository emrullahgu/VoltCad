// collab-binding (Dalga 4B): belge ↔ CRDT çift yönlü bağlama (src/collab/binding.js), document.commit(…, {remote:true}),
// işlem günlüğü kind:'remote'.
// Kabul (plan §3.5): A'daki LINE ekleme/taşıma/silme B'de aynı UID ve içerikle görünür, B'nin geri al yığını boş kalır;
// eşzamanlı düzenlemede kazanan belirlenimci; TRIM ve PEDIT gibi UID devreden işlemler doğru aktarılır; 1000 işlemlik fuzz
// sonunda eşler yakınsar, yansıma döngüsü olmaz; ops.test.js ve journal.test.js gerilemez (ayrı dosyalarda koşar).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument, newItemId } from '../src/document.js';
import { registry, registerCommitHook, registerNativeHook, registerCollabField } from '../src/ext-api.js';
import { createGroup } from '../src/groups.js';
import { trimEntity } from '../src/modify.js';
import { applyOps } from '../src/ops.js';
import { Journal, entryText, JOURNAL_KINDS } from '../src/journal.js';
import { crdt as A, createCrdtDoc } from '../src/collab/crdt-adapter.js';
import { readSnapshot, canonicalVcad } from '../src/collab/model.js';
import { bindDocument, compareDocToCrdt, REST_COLLECTIONS } from '../src/collab/binding.js';
import { canonicalJson } from '../src/plugin-host.js';

/** tekrarlanabilir sözde rastgele (mulberry32) */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const line = (x, y, extra = {}) => ({ type: 'LINE', layer: '0', startPoint: { x, y, z: 0 }, endPoint: { x: x + 10, y, z: 0 }, ...extra });

/**
 * Sanal ağ: her eşin CRDT güncellemesi diğerlerine kuyruktan iletilir. delay=false: hemen; true: deliver() çağrılana dek
 * bekler (eşzamanlılık). sent: üretilen güncelleme sayısı (yansıma denetimi).
 */
function network() {
  const peers = [];
  const queue = [];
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
    /** kuyruktaki iletileri (rnd verilirse karışık sırayla) uygular; bunlar yeni ileti doğurursa onlar da iletilir */
    deliver(rnd = null) {
      let n = 0;
      while (queue.length) {
        const i = rnd ? Math.floor(rnd() * queue.length) : 0;
        const [q, u] = queue.splice(i, 1)[0];
        A.applyUpdate(q.y, u, 'net');
        n++;
      }
      return n;
    },
  };
  return net;
}

/** A oturumu açar (publish), diğerleri katılır (join) */
function session(n = 2, { seedDoc = null, clientIds = null, fields = [] } = {}) {
  const net = network();
  const out = [];
  for (let i = 0; i < n; i++) {
    const doc = i === 0 && seedDoc ? seedDoc : new CadDocument();
    const y = createCrdtDoc({ clientId: clientIds ? clientIds[i] : 1000 + i });
    if (i > 0) A.applyUpdate(y, A.encodeState(out[0].y), 'net');
    const p = { doc, y, name: String.fromCharCode(65 + i) };
    p.b = bindDocument(doc, y, { mode: i === 0 ? 'publish' : 'join', fields, peer: p.name, remotePeer: 'peer' });
    net.add(p);
    out.push(p);
  }
  return { net, peers: out };
}

const entsByUid = (doc) => doc.order.map((id) => doc.items.get(id).e);
const uidsOf = (doc) => entsByUid(doc).map((e) => e.uid);
const findUid = (doc, uid) => { for (const it of doc.items.values()) if (it.e.uid === uid) return it; return null; };
/** Senkronize edilen içeriğin kanonik özeti (oturum kimlikleri ve yerel alanlar hariç) */
function docDigest(doc) {
  const v = canonicalVcad(doc.toNative());
  delete v.docExt;
  v.layouts = v.layouts.map((L) => ({ ...L, entities: L.entities }));
  return canonicalJson(v);
}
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

// ------------------------------------------------------------------ temel akış

test('A: LINE ekle / taşı / sil → B aynı UID ve içerik; B geri al yığını boş; kind remote', () => {
  const { peers: [a, b] } = session(2);
  const kinds = [];
  const off = registerCommitHook(({ doc, kind, op }) => { if (doc === b.doc) kinds.push([kind, op.remote, op.peer]); });
  try {
    const [id] = a.doc.addEntities('Çizgi', [line(0, 0)]);
    const uid = a.doc.items.get(id).e.uid;
    const itB = findUid(b.doc, uid);
    assert.ok(itB, 'B nesneyi görmeli');
    assert.deepEqual(itB.e, a.doc.items.get(id).e);
    assert.equal(b.doc.undoStack.length, 0);
    assert.equal(b.doc.redoStack.length, 0);

    a.doc.transformIds('Taşı', [id], [1, 0, 0, 1, 5, 7]);
    assert.equal(findUid(b.doc, uid).e.startPoint.x, 5);
    assert.equal(findUid(b.doc, uid).e.startPoint.y, 7);
    assert.deepEqual(findUid(b.doc, uid).e, a.doc.items.get(id).e);

    a.doc.deleteIds('Sil', [id]);
    assert.equal(findUid(b.doc, uid), null);
    assert.equal(b.doc.undoStack.length, 0, 'uzak değişiklik B\'nin geri al yığınına girmez');

    // A'nın geri alması da (yerel adım) B'ye gider
    a.doc.undo();
    assert.deepEqual(findUid(b.doc, uid)?.e, findUid(a.doc, uid).e, 'geri alınan silme aynı UID ile döner');
    assert.equal(b.doc.undoStack.length, 0);
    assert.ok(kinds.length >= 4 && kinds.every(([k, r, p]) => k === 'remote' && r === true && p === 'peer'), JSON.stringify(kinds));
    assertConverged([a, b]);
  } finally { off(); }
});

test('B ters yönde de çalışır; B\'nin kendi adımı yalnız B\'nin geri al yığınında', () => {
  const { peers: [a, b] } = session(2);
  const [id] = a.doc.addEntities('Çizgi', [line(0, 0)]);
  const uid = a.doc.items.get(id).e.uid;
  const idB = findUid(b.doc, uid).id;
  b.doc.modifyIds('Renk', [idB], (e) => { e.colorIndex = 1; });
  assert.equal(a.doc.items.get(id).e.colorIndex, 1);
  assert.equal(a.doc.undoStack.length, 1, 'A\'nın yığınında yalnız kendi eklemesi');
  assert.equal(b.doc.undoStack.length, 1);
  b.doc.undo();
  assert.equal(a.doc.items.get(id).e.colorIndex, undefined);
  b.doc.redo();
  assert.equal(a.doc.items.get(id).e.colorIndex, 1);
  assertConverged([a, b]);
});

test('işlem günlüğü: uzak adım kind "remote", ileri yönde işlemler, peer alanı, "Uzak:" metni', () => {
  assert.ok(JOURNAL_KINDS.includes('remote'));
  const { peers: [a, b] } = session(2);
  const j = new Journal({ session: 'jtest', user: 'yerel' });
  const off = registerCommitHook(({ doc, kind, op }) => { if (doc === b.doc) j.record({ kind, op, docKey: 'k' }); });
  try {
    const [id] = a.doc.addEntities('Çizgi', [line(0, 0)]);
    a.doc.modifyIds('Renk', [id], (e) => { e.colorIndex = 3; });
    const ens = j.list();
    assert.equal(ens.length, 2);
    assert.ok(ens.every((e) => e.kind === 'remote' && e.peer === 'peer-1'), 'etiket değil, oturum takma adı');
    assert.ok(ens.every((e) => e.user === 'peer-1'), 'uzak adımın kullanıcısı yerel kullanıcı değil, kaynak eşin takma adıdır');
    // peer etiketi yoksa kullanıcı boş kalır (yerel ad yazılmaz); yerel adım yine yerel kullanıcıyla
    assert.equal(j.record({ kind: 'remote', op: { label: 'x', changes: [] } }).user, '');
    assert.equal(j.record({ kind: 'commit', op: { label: 'y', changes: [] } }).user, 'yerel');
    assert.equal(ens[0].ops[0].op, 'add');
    assert.equal(ens[1].ops[0].op, 'mod');
    assert.equal(ens[1].ops[0].entity.colorIndex, 3);
    assert.match(entryText(ens[0]), /^Uzak: /);
  } finally { off(); }
});

test('uzak commit: UID damgası / kısıt çözümü / işlem kancası çalışmaz, yığınlar değişmez', () => {
  const doc = new CadDocument();
  const [id0] = doc.addEntities('x', [line(0, 0)]);
  const undoLen = doc.undoStack.length;
  let tx = 0;
  registry.txHooks = registry.txHooks || [];
  const h = { before: () => { tx++; }, after: () => { tx++; } };
  registry.txHooks.push(h);
  try {
    const e = { ...line(5, 5), uid: 'uzakuid0000000000000000001' };
    const id = newItemId();
    doc.commit('uzak', [{ id, before: null, after: e }], null, { remote: true, peer: 'B' });
    assert.equal(doc.items.get(id).e.uid, 'uzakuid0000000000000000001', 'UID korunur');
    assert.equal(tx, 0, 'eklenti işlem kancası çalışmaz');
    assert.equal(doc.undoStack.length, undoLen);
    assert.equal(doc.redoStack.length, 0);
    doc.commit('uzak boş', [], null, { remote: true }); // boş: hiçbir şey yapmaz
    assert.equal(doc.items.size, 2);
    assert.ok(doc.items.has(id0));
  } finally { registry.txHooks.splice(registry.txHooks.indexOf(h), 1); }
});

// ------------------------------------------------------------------ eşzamanlılık

function concurrentMove(clientIds) {
  const { net, peers: [a, b] } = session(2, { clientIds });
  const [id] = a.doc.addEntities('Çizgi', [line(0, 0)]);
  const uid = a.doc.items.get(id).e.uid;
  const idB = findUid(b.doc, uid).id;
  net.delay = true;
  a.doc.transformIds('Taşı A', [id], [1, 0, 0, 1, 100, 0]);
  b.doc.transformIds('Taşı B', [idB], [1, 0, 0, 1, 0, 200]);
  a.doc.modifyIds('Renk A', [id], (e) => { e.colorIndex = 5; }); // farklı alan grubu: korunur
  net.deliver();
  assertConverged([a, b], 'eşzamanlı taşıma');
  const e = findUid(a.doc, uid).e;
  assert.equal(e.colorIndex, 5, 'renk (s grubu) taşımadan (g grubu) bağımsız korunur');
  return e.startPoint;
}

test('eşzamanlı düzenleme: kazanan belirlenimci (istemci kimliğine bağlı), alan grupları korunur', () => {
  const p1 = concurrentMove([1, 2]), p2 = concurrentMove([1, 2]);
  assert.deepEqual(p1, p2, 'aynı kimliklerle aynı sonuç');
  const p3 = concurrentMove([2, 1]);
  const won = (p) => (p.x === 100 ? 'A' : p.y === 200 ? 'B' : '?');
  assert.notEqual(won(p1), '?');
  assert.notEqual(won(p3), '?');
  assert.notEqual(won(p1), won(p3), 'istemci kimlikleri yer değiştirince kazanan da değişir (rastlantı değil, kural)');
});

test('eşzamanlı silme düzenlemeyi yener', () => {
  const { net, peers: [a, b] } = session(2);
  const [id] = a.doc.addEntities('Çizgi', [line(0, 0)]);
  const uid = a.doc.items.get(id).e.uid;
  net.delay = true;
  a.doc.deleteIds('Sil', [id]);
  b.doc.modifyIds('Renk', [findUid(b.doc, uid).id], (e) => { e.colorIndex = 2; });
  net.deliver();
  assert.equal(findUid(a.doc, uid), null);
  assert.equal(findUid(b.doc, uid), null);
  assertConverged([a, b]);
});

test('eşzamanlı aynı yere ekleme: sıra bütün eşlerde aynı', () => {
  const { net, peers: [a, b, c] } = session(3);
  a.doc.addEntities('ilk', [line(0, 0), line(0, 50)]);
  net.delay = true;
  a.doc.addEntities('A', [line(1, 1)]);
  b.doc.addEntities('B', [line(2, 2)]);
  c.doc.addEntities('C', [line(3, 3), line(4, 4)]);
  net.deliver(rng(7));
  assertConverged([a, b, c]);
  assert.equal(a.doc.order.length, 6);
});

test('yerel geri al, uzak eşin yeniden eklediği UID\'yi diriltirse belgede tek kopya kalır', () => {
  const { peers: [a, b] } = session(2);
  const [id] = a.doc.addEntities('Çizgi', [line(0, 0)]);
  const uid = a.doc.items.get(id).e.uid;
  b.doc.transformIds('Taşı B', [findUid(b.doc, uid).id], [1, 0, 0, 1, 1, 1]);
  a.doc.deleteIds('Sil A', [id]);
  assert.equal(findUid(b.doc, uid), null);
  b.doc.undo(); // B'nin taşıması geri alınır: nesne B'de dirilir → A'ya yeni öğe olarak gelir
  assert.ok(findUid(a.doc, uid));
  a.doc.undo(); // A'nın silmesi geri alınır: eski öğe döner → aynı UID iki öğede olmamalı
  const count = (d) => [...d.items.values()].filter((it) => it.e.uid === uid).length;
  assert.equal(count(a.doc), 1);
  assert.equal(count(b.doc), 1);
  assert.equal(a.b.stats.duplicates, 1);
  assertConverged([a, b]);
});

test('sırasız teslim: geçici eksik kayıt belgeye yazılmaz, sonunda yakınsar', () => {
  const { net, peers: [a, b, c] } = session(3);
  const [id] = a.doc.addEntities('Çizgi', [line(0, 0)]);
  const uid = a.doc.items.get(id).e.uid;
  net.delay = true;
  c.doc.transformIds('C1', [findUid(c.doc, uid).id], [1, 0, 0, 1, 1, 0]);
  c.doc.transformIds('C2', [findUid(c.doc, uid).id], [1, 0, 0, 1, 1, 0]);
  // A'ya C'nin ikinci güncellemesi birinciden önce gelir
  const toA = net.queue.filter(([q]) => q === a);
  assert.equal(toA.length, 2);
  A.applyUpdate(a.y, toA[1][1], 'net');
  assert.ok(findUid(a.doc, uid).e.startPoint, 'A\'nın nesnesi geometrisini kaybetmez');
  A.applyUpdate(a.y, toA[0][1], 'net');
  net.queue.splice(0, net.queue.length, ...net.queue.filter(([q]) => q !== a));
  net.deliver();
  assert.equal(findUid(a.doc, uid).e.startPoint.x, 2);
  assertConverged([a, b, c]);
});

// ------------------------------------------------------------------ UID devreden işlemler

test('TRIM: daire → yay (UID devralınır) B\'de aynı UID ile yerinde değişir; sıra korunur', () => {
  const { peers: [a, b] } = session(2);
  const ids = a.doc.addEntities('başlangıç', [
    line(-20, 0, { endPoint: { x: 20, y: 0, z: 0 } }),
    { type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 10 },
    line(-20, 3, { endPoint: { x: 20, y: 3, z: 0 } }),
    line(100, 100),
  ]);
  const circle = ids[1];
  const uid = a.doc.items.get(circle).e.uid;
  const r = trimEntity(a.doc, circle, 0, 10); // üst yay tıklanır
  assert.ok(r?.remove && r.add.length === 1, 'kırpma sonucu');
  a.doc.commit('TRIM', [{ id: circle, before: structuredClone(a.doc.items.get(circle).e), after: null }, ...r.add.map((e) => ({ id: newItemId(), before: null, after: e }))]);
  const arcA = findUid(a.doc, uid);
  assert.equal(arcA?.e.type, 'ARC', 'A: UID devralındı');
  const arcB = findUid(b.doc, uid);
  assert.equal(arcB?.e.type, 'ARC', 'B: aynı UID ARC oldu');
  assert.deepEqual(arcB.e, arcA.e);
  assert.equal(b.doc.items.size, 4, 'B\'de çift nesne yok');
  assert.deepEqual(uidsOf(b.doc), uidsOf(a.doc), 'çizim sırası aynı');
  assertConverged([a, b]);
  a.doc.undo(); // geri al: daire geri gelir (aynı UID)
  assert.equal(findUid(b.doc, uid).e.type, 'CIRCLE');
  assert.deepEqual(uidsOf(b.doc), uidsOf(a.doc));
  assertConverged([a, b]);
});

test('PEDIT: çizgi → polyline (UID devralınır) ve birleştirme (silinenler kalkar)', () => {
  const { peers: [a, b] } = session(2);
  const [l1, l2] = a.doc.addEntities('başlangıç', [line(0, 0), line(10, 0)]);
  const u1 = a.doc.items.get(l1).e.uid, u2 = a.doc.items.get(l2).e.uid;
  const e1 = a.doc.items.get(l1).e;
  const poly = { type: 'LWPOLYLINE', layer: e1.layer, uid: u1, vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }], shape: false };
  a.doc.commit('PEDIT', [
    { id: l1, before: structuredClone(e1), after: null },
    { id: l2, before: structuredClone(a.doc.items.get(l2).e), after: null },
    { id: newItemId(), before: null, after: poly },
  ]);
  const pA = findUid(a.doc, u1), pB = findUid(b.doc, u1);
  assert.equal(pA.e.type, 'LWPOLYLINE');
  assert.deepEqual(pB.e, pA.e);
  assert.equal(findUid(b.doc, u2), null);
  assert.equal(b.doc.items.size, 1);
  assertConverged([a, b]);
});

// ------------------------------------------------------------------ nesne dışı veri

test('katman, blok, kısıt, grup, çizim sırası ve eklenti verisi senkronize edilir', () => {
  const unField = registerCollabField({ key: 'bindtest', scope: 'doc' });
  const store = new WeakMap();
  const hook = { key: 'bindtest', save: (d) => store.get(d), load: (d, v) => { if (v === undefined) store.delete(d); else store.set(d, v); } };
  registerNativeHook(hook);
  try {
    const { peers: [a, b] } = session(2, { fields: [{ key: 'bindtest', scope: 'doc' }] });
    // katman (İşlem API'si: commit + kanca)
    applyOps(a.doc, [{ op: 'layer', name: 'ELEKTRIK', props: { color: '#ff0000' } }], { label: 'Katman' });
    assert.equal(b.doc.layers.get('ELEKTRIK')?.color, '#ff0000');
    // commit dışı katman değişikliği + 'change'
    a.doc.layers.get('ELEKTRIK').off = true; a.doc.emit('change');
    assert.equal(b.doc.layers.get('ELEKTRIK').off, true);
    // blok + INSERT (blok önce, nesne sonra kurulur)
    a.doc.blocks.set('KUTU', { name: 'KUTU', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0)] });
    a.doc.emit('change');
    const [ins] = a.doc.addEntities('Ekle', [{ type: 'INSERT', layer: 'ELEKTRIK', name: 'KUTU', insertionPoint: { x: 5, y: 5, z: 0 } }]);
    const insB = findUid(b.doc, a.doc.items.get(ins).e.uid);
    assert.ok(b.doc.blocks.get('KUTU'));
    assert.ok(insB.prims.length > 0, 'B\'de blok içeriği çizilir');
    // kısıt (yerel kimlik eşlenir)
    const [p, q] = a.doc.addEntities('iki', [line(0, 0), line(0, 20)]);
    a.doc.addConstraint({ type: 'parallel', a: { id: p }, b: { id: q } });
    assert.equal(b.doc.constraints.length, 1);
    const cB = b.doc.constraints[0];
    assert.equal(b.doc.items.get(cB.a.id).e.uid, a.doc.items.get(p).e.uid);
    assert.equal(b.doc.items.get(cB.b.id).e.uid, a.doc.items.get(q).e.uid);
    // grup
    createGroup(a.doc, { name: 'G1', ids: [p, q] });
    const gB = [...b.doc.groups.values()][0];
    assert.equal(gB?.name, 'G1');
    assert.deepEqual(gB.ids.map((id) => b.doc.items.get(id).e.uid).sort(), [p, q].map((id) => a.doc.items.get(id).e.uid).sort());
    // silinen nesnenin kısıtı iki eşte de kalkar
    a.doc.deleteIds('Sil', [q]);
    assert.equal(a.doc.constraints.length, 0);
    assert.equal(b.doc.constraints.length, 0);
    // çizim sırası (commit dışı REORDER)
    a.doc.reorder([ins], 'back');
    assert.deepEqual(uidsOf(b.doc), uidsOf(a.doc));
    // eklenti verisi (registerCollabField 'doc')
    store.set(a.doc, { n: 42 });
    a.doc.addEntities('tetik', [line(50, 50)]);
    assert.deepEqual(store.get(b.doc), { n: 42 });
    assertConverged([a, b]);
  } finally {
    unField();
    registry.nativeHooks.splice(registry.nativeHooks.indexOf(hook), 1);
  }
});

test('pafta: açık pafta belgesinin adımları karşı eşe gider (açılmamış paftada ham liste, açılınca belge)', () => {
  const seed = new CadDocument();
  seed.layouts = [{ name: 'Pafta1', tab: 1, entities: [line(0, 0)], viewports: [] }];
  const { peers: [a, b] } = session(2, { seedDoc: seed });
  const pdA = a.doc.paperDoc(a.doc.layouts[0]);
  const [id] = pdA.addEntities('Pafta çizgisi', [line(30, 30)]);
  const uid = pdA.items.get(id).e.uid;
  const LB = b.doc.layouts.find((L) => L.name === 'Pafta1');
  assert.ok(LB.entities.some((e) => e.uid === uid), 'B: açılmamış paftanın listesine eklendi');
  const pdB = b.doc.paperDoc(LB);
  pdA.modifyIds('Renk', [id], (e) => { e.colorIndex = 4; });
  assert.equal(findUid(pdB, uid).e.colorIndex, 4, 'B: açık pafta belgesinde yerinde değişti');
  assert.equal(pdB.undoStack.length, 0);
  assertConverged([a, b]);
});

test('katılan eş: CRDT\'den yüklenir, yerel (senkronize edilmeyen) veri korunur; yansıma yok', () => {
  const seed = new CadDocument();
  seed.addEntities('x', [line(0, 0), line(5, 5, { colorIndex: 2 })]);
  const { net, peers: [a, b] } = session(2, { seedDoc: seed });
  assert.deepEqual(uidsOf(b.doc), uidsOf(a.doc));
  assert.equal(b.doc.undoStack.length, 0);
  const before = net.sent;
  a.doc.addEntities('y', [line(9, 9)]);
  assert.equal(net.sent - before, 1, 'tek yerel adım → tek güncelleme (B yansıtmaz)');
  assert.equal(b.b.stats.echoWrites, 0);
  assertConverged([a, b]);
});

// ------------------------------------------------------------------ fuzz

test('fuzz: 3 eş, 1000 rastgele işlem, karışık teslim → yakınsama, yansıma yok', () => {
  const R = rng(Number(process.env.COLLAB_FUZZ_SEED) || 20261220);
  const { net, peers } = session(3);
  peers[0].doc.addEntities('başlangıç', Array.from({ length: 8 }, (_, i) => line(i * 15, 0)));
  net.delay = true;
  const pick = (arr) => arr[Math.floor(R() * arr.length)];
  let ops = 0;
  while (ops < 1000) {
    const p = pick(peers), d = p.doc;
    const ids = [...d.items.keys()];
    const r = R();
    try {
      if (r < 0.2 || ids.length < 3) d.addEntities('ekle', [line(Math.round(R() * 200), Math.round(R() * 200), R() < 0.3 ? { colorIndex: 1 + Math.floor(R() * 7) } : {})]);
      else if (r < 0.38) d.transformIds('taşı', [pick(ids)], [1, 0, 0, 1, Math.round(R() * 20 - 10), Math.round(R() * 20 - 10)]);
      else if (r < 0.5) d.modifyIds('renk', [pick(ids)], (e) => { e.colorIndex = 1 + Math.floor(R() * 7); });
      else if (r < 0.6) d.deleteIds('sil', [pick(ids)]);
      else if (r < 0.68) { // yer değiştirme (TRIM/PEDIT benzeri): UID devralınır, tür değişir
        const id = pick(ids), e = d.items.get(id).e;
        const poly = { type: 'LWPOLYLINE', layer: e.layer, uid: e.uid, vertices: [{ x: R() * 50, y: 0 }, { x: R() * 50, y: 10 }], shape: false };
        d.commit('değiştir', [{ id, before: structuredClone(e), after: null }, { id: newItemId(), before: null, after: poly }]);
      } else if (r < 0.78) d.undo();
      else if (r < 0.84) d.redo();
      else if (r < 0.9) d.reorder([pick(ids)], R() < 0.5 ? 'back' : 'front');
      else if (r < 0.95) d.transformIds('kopyala', [pick(ids)], [1, 0, 0, 1, 3, 3], true);
      else net.deliver(R); // ara teslim
    } catch (err) { assert.fail(`işlem ${ops}: ${err.stack}`); }
    ops++;
    if (R() < 0.15) { // kısmi teslim: bazı iletiler gecikir
      const k = Math.floor(R() * net.queue.length);
      for (let i = 0; i < k; i++) { const j = Math.floor(R() * net.queue.length); const [q, u] = net.queue.splice(j, 1)[0]; A.applyUpdate(q.y, u, 'net'); }
    }
  }
  net.deliver(R);
  assertConverged(peers, 'fuzz');
  for (const p of peers) {
    assert.ok(p.b.stats.remoteTx > 0, `${p.name} uzak işlem almalı`);
    // geri al yığınlarında yalnız yerel adımlar (uzak değişiklik yok)
    assert.ok(p.doc.undoStack.every((s) => !s.remote));
  }
  // yansıma döngüsü yok: teslimden sonra ağ sessizdir
  const sent = net.sent;
  net.deliver();
  assert.equal(net.sent, sent);
});

test('geri kalan koleksiyonlar listesi nesneleri içermez', () => {
  assert.ok(!REST_COLLECTIONS.includes('entities'));
  assert.ok(REST_COLLECTIONS.includes('layers') && REST_COLLECTIONS.includes('constraints'));
});

test('oturum sürerken yerel olarak başka dosya açılırsa ortak belgeye yazılmaz, bağlama kopar', () => {
  const { net, peers: [a, b] } = session(2);
  a.doc.addEntities('x', [line(0, 0)]);
  const s = net.sent, n = b.doc.items.size;
  const other = new CadDocument();
  other.addEntities('y', [line(7, 7), line(8, 8), line(9, 9)]);
  a.doc.loadNative(other.toNative(), 'baska.vcad');
  assert.equal(a.b.stats.detached, true);
  assert.equal(net.sent, s, 'yeni dosya ağa gitmez');
  assert.equal(b.doc.items.size, n);
});

test('destroy sonrası bağlama hiçbir şey yazmaz ve uygulamaz', () => {
  const { net, peers: [a, b] } = session(2);
  b.b.destroy();
  const s = net.sent;
  a.doc.addEntities('x', [line(0, 0)]);
  assert.equal(b.doc.items.size, 0, 'B artık uygulamaz');
  b.doc.addEntities('y', [line(1, 1)]);
  assert.equal(net.sent, s + 1, 'B artık yazmaz (yalnız A\'nın adımı)');
});

// ------------------------------------------------------------------ inceleme düzeltmeleri (collab-binding-fix)

test('uzak uygulama sırasında kancanın yaptığı yerel commit kaybolmaz, eşlere gider', () => {
  const { peers: [a, b] } = session(2);
  let fired = 0;
  // B'nin bir kancası uzak adımı görünce türetilmiş bir nesne ekler (eklenti onChange → applyOps benzeri)
  const off = registerCommitHook(({ doc, kind }) => {
    if (doc !== b.doc || kind !== 'remote' || fired) return;
    fired++;
    b.doc.addEntities('Türetilmiş', [line(100, 100)]);
  });
  try {
    a.doc.addEntities('Çizgi', [line(0, 0)]);
    assert.equal(fired, 1);
    assert.equal(b.doc.items.size, 2);
    assert.equal(a.doc.items.size, 2, 'türetilmiş nesne A\'ya da ulaşır');
    assert.equal(b.doc.undoStack.length, 1, 'yerel türetilmiş adım B\'nin geri al yığınında');
    assertConverged([a, b]);
    // B kendi adımını geri alınca A'dan da kalkar
    b.doc.undo();
    assert.equal(a.doc.items.size, 1);
    assertConverged([a, b]);
  } finally { off(); }
});

test('yinelenen UID temizliği sırasında kancanın yaptığı yerel commit de yazılır', () => {
  const { peers: [a, b] } = session(2);
  const [id] = a.doc.addEntities('Çizgi', [line(0, 0)]);
  const uid = a.doc.items.get(id).e.uid;
  // B'de aynı UID'li ikinci bir kopya oluştur (uzak + yerel diriltme durumunun benzetimi)
  const bid = [...b.doc.items.keys()][0];
  const dupId = newItemId();
  b.doc.commit('x', [{ id: dupId, before: null, after: { ...line(50, 50), uid } }], null, { remote: true });
  let fired = 0;
  const off = registerCommitHook(({ doc, kind }) => {
    if (doc !== b.doc || kind !== 'remote' || fired) return;
    fired++;
    b.doc.addEntities('Türetilmiş', [line(200, 200)]);
  });
  try {
    b.doc.modifyIds('Renk', [dupId], (e) => { e.colorIndex = 5; }); // dupId kazanır, bid geri al yığınına girmeden kalkar
    assert.ok(!b.doc.items.has(bid));
    assert.equal(fired, 1);
    assertConverged([a, b]);
  } finally { off(); }
});

test('KVKK: eşin görünen adı (remotePeer) işlem günlüğüne olduğu gibi yazılmaz', () => {
  const j = new Journal({ session: 'kvkk', user: 'yerel' });
  const op = (peer) => ({ label: 'x', changes: [], peer });
  const e1 = j.record({ kind: 'remote', op: op('Ayşe Yılmaz') });
  const e2 = j.record({ kind: 'remote', op: op('Ayşe Yılmaz'), user: 'Ayşe Yılmaz' });
  const e3 = j.record({ kind: 'remote', op: op('Mehmet Demir') });
  const all = JSON.stringify(j.list());
  assert.ok(!all.includes('Ayşe') && !all.includes('Mehmet'), 'gerçek ad günlükte yok');
  assert.equal(e1.peer, 'peer-1');
  assert.equal(e2.peer, 'peer-1', 'aynı eş aynı takma adı alır');
  assert.equal(e2.user, 'peer-1', 'uzak adımda ctx.user da yok sayılır');
  assert.equal(e3.peer, 'peer-2');
  // başka günlük örneği (yeni oturum): eşleme taşınmaz
  assert.equal(new Journal({ session: 'kvkk2' }).record({ kind: 'remote', op: op('Mehmet Demir') }).peer, 'peer-1');
  // bağlama üzerinden: oturum etiketi gerçek ad olsa da günlüğe takma ad gider
  const net = network();
  const pa = { doc: new CadDocument(), y: createCrdtDoc({ clientId: 7001 }), name: 'A' };
  pa.b = bindDocument(pa.doc, pa.y, { mode: 'publish' });
  net.add(pa);
  const pb = { doc: new CadDocument(), y: createCrdtDoc({ clientId: 7002 }), name: 'B' };
  A.applyUpdate(pb.y, A.encodeState(pa.y), 'net');
  pb.b = bindDocument(pb.doc, pb.y, { mode: 'join', remotePeer: 'Ayşe Yılmaz' });
  net.add(pb);
  const jb = new Journal({ session: 'kvkk3' });
  const off = registerCommitHook(({ doc, kind, op: o }) => { if (doc === pb.doc) jb.record({ kind, op: o }); });
  try {
    pa.doc.addEntities('Çizgi', [line(0, 0)]);
    const ens = jb.list();
    assert.equal(ens.length, 1);
    assert.equal(ens[0].peer, 'peer-1');
    assert.ok(!JSON.stringify(ens).includes('Ayşe'));
  } finally { off(); pa.b.destroy(); pb.b.destroy(); }
});

test('r6-pafta: pafta yeniden adlandırma, kopyalama ve pencere değişikliği karşı eşe gider; nesne kaybolmaz', async () => {
  const { renameLayout, duplicateLayout, deleteLayout } = await import('../src/layout/list.js');
  const { editVps } = await import('../src/layout/vpitems.js');
  const seed = new CadDocument();
  const vp = { type: 'VIEWPORT', uid: 'vp1', layer: '0', viewportCenter: { x: 50, y: 50, z: 0 }, width: 40, height: 40, displayCenter: { x: 0, y: 0 }, viewHeight: 40, targetPoint: { x: 0, y: 0, z: 0 }, status: 2 };
  seed.layouts = [{ name: 'P1', tab: 1, entities: [line(0, 0)], viewports: [vp] }];
  const { peers: [a, b] } = session(2, { seedDoc: seed });
  const LA = a.doc.layouts[0], pd = a.doc.paperDoc(LA);
  const sizes = () => b.doc.layouts.map((L) => [L.name, (L._doc ? L._doc.order.length : L.entities.length), L.viewports.length]);
  renameLayout(a.doc, LA, 'Zemin'); assert.deepEqual(sizes(), [['Zemin', 1, 1]]);
  duplicateLayout(a.doc, LA); assert.deepEqual(sizes(), [['Zemin', 1, 1], ['Zemin (2)', 1, 1]]);
  editVps(pd, 'x', [LA.viewports[0]], (v) => { v.viewHeight = 80; }); assert.equal(b.doc.layouts[0].viewports[0].viewHeight, 80);
  deleteLayout(a.doc, a.doc.layouts[1]); assert.deepEqual(sizes(), [['Zemin', 1, 1]]);
  a.doc.undo(); assert.deepEqual(sizes(), [['Zemin', 1, 1], ['Zemin (2)', 1, 1]]);
});

test('r6-pafta: commit dışı pafta silme ve ad değiştirme eski adlı nesne bırakmaz (katılan eşte silinen pafta dirilmez)', () => {
  const seed = new CadDocument();
  seed.layouts = ['P1', 'P2'].map((name, i) => ({ name, tab: i + 1, entities: [line(i, 0)], viewports: [] }));
  const { peers: [a] } = session(2, { seedDoc: seed });
  a.doc.layouts = a.doc.layouts.filter((L) => L.name !== 'P2'); a.doc.emit('change');
  const katil = () => { const y = createCrdtDoc({ clientId: 77 }), doc = new CadDocument(); A.applyUpdate(y, A.encodeState(a.y), 'net'); bindDocument(doc, y, { mode: 'join', peer: 'K', remotePeer: 'peer' }); return doc.layouts.map((L) => [L.name, L._doc ? L._doc.order.length : L.entities.length]); };
  assert.deepEqual(katil(), [['P1', 1]]);
  a.doc.layouts[0].name = 'Zemin'; a.doc.emit('change');
  assert.deepEqual(katil(), [['Zemin', 1]]);
});

test('r6-pafta: CHSPACE ve pafta adı çakışması karşı eşte nesne kaybettirmez', async () => {
  const { changeSpace } = await import('../src/ext/paper.js');
  const { renameLayout } = await import('../src/layout/list.js');
  const seed = new CadDocument();
  seed.layouts = [{ name: 'P1', tab: 1, entities: [line(0, 0), line(0, 5)], viewports: [] }];
  const { peers: [a, b] } = session(2, { seedDoc: seed });
  const L = a.doc.layouts[0], pd = a.doc.paperDoc(L);
  const n = () => [b.doc.order.length, b.doc.layouts[0]._doc ? b.doc.layouts[0]._doc.order.length : b.doc.layouts[0].entities.length];
  changeSpace(pd, a.doc, [pd.order[0]], [2, 0, 0, 2, 0, 0]); assert.deepEqual(n(), [1, 1]);
  pd.undo(); assert.deepEqual(n(), [0, 2]);
  pd.redo(); assert.deepEqual(n(), [1, 1]);
  changeSpace(a.doc, pd, [a.doc.order[0]], [0.5, 0, 0, 0.5, 0, 0]); assert.deepEqual(n(), [0, 2]);
  a.doc.undo(); assert.deepEqual(n(), [1, 1]);
  renameLayout(a.doc, L, 'Zemin', { lead: pd }); pd.undo(); assert.deepEqual(n(), [1, 1]);
});
