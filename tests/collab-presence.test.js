// collab-presence (Dalga 4C): varlık bilgisi — imleç, seçim, etkin komut, görünüm takibi, yumuşak kilit. Kabul (plan §3.5):
// zaman aşımında eş düşer; yayın 10–20 Hz ile sınırlanır; yumuşak kilit tablosu doğru tutulur; binlerce UID seçiminde yalnız
// sınırlayıcı kutu gönderilir; awareness verisi (görünen ad dahil) kalıcı tutulmaz, görünen ad varsayılan olarak takma addır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createPresence, connectPresence, encodePresence, decodePresence, sanitizeState, summarizeSelection, pseudonymCode, peerColor,
  lockBefore, emptyState, cleanText, PresenceError, MIN_HZ, MAX_HZ, DEFAULT_HZ, DEFAULT_TIMEOUT, SEL_UID_MAX, LOCK_MAX, MAX_STATE_BYTES,
  MAX_PEERS, NAME_MAX, PEER_COLORS,
} from '../src/collab/presence.js';
import { createSyncProvider, createMemoryHub } from '../src/collab/transport.js';
import { createCrdtDoc } from '../src/collab/crdt-adapter.js';
import { generateRoomSecret, generateRoomId, deriveRoomKeys } from '../src/collab/crypto.js';

const P1 = '1111111111111111', P2 = '2222222222222222', P3 = 'aaaaaaaaaaaaaaaa';

/** Deterministik sahte saat + zamanlayıcılar */
function fakeClock(start = 1000) {
  let now = start, seq = 0;
  const q = new Map(); // id → {at, fn, every}
  const timers = {
    setTimeout(fn, ms) { const id = ++seq; q.set(id, { at: now + ms, fn }); return id; },
    clearTimeout(id) { q.delete(id); },
    setInterval(fn, ms) { const id = ++seq; q.set(id, { at: now + ms, fn, every: ms }); return id; },
    clearInterval(id) { q.delete(id); },
  };
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      let next = null;
      for (const [id, j] of q) if (j.at <= end && (!next || j.at < next[1].at || (j.at === next[1].at && id < next[0]))) next = [id, j];
      if (!next) break;
      const [id, j] = next;
      now = j.at;
      if (j.every) j.at += j.every; else q.delete(id);
      j.fn();
    }
    now = end;
  }
  return { timers, now: () => now, advance, pending: () => q.size };
}

/** İki (ya da daha çok) eşi doğrudan bağlayan bellek bağlantısı (eşzamanlı teslim) */
function link(clock, ids, opts = {}) {
  const ps = new Map();
  ps.cut = new Set(); // bağlantısı kopan eşler (iletileri kimseye ulaşmaz)
  for (const id of ids) {
    ps.set(id, createPresence({ peerId: id, now: clock.now, timers: clock.timers, ...opts,
      send: (b) => { if (ps.cut.has(id)) return; for (const [o, p] of ps) if (o !== id) p.receive(b, id); } }));
  }
  return ps;
}

test('kodlama: gidiş-dönüş ve doğrulama', () => {
  const st = { name: 'Ayşe', cursor: [1.5, -2], space: 'Pafta1', sel: { uids: ['A1', 'B2'] }, cmd: 'move', view: [0, 0, 10, 5], locks: [['A1', 3]], follow: P2 };
  const m = decodePresence(encodePresence({ clock: 4, lamport: 9, state: st }));
  assert.equal(m.clock, 4); assert.equal(m.lamport, 9);
  assert.deepEqual(m.state, st);
  assert.equal(decodePresence(encodePresence({ clock: 1, lamport: 0, state: null })).state, null);
  assert.throws(() => decodePresence('x'), PresenceError);
  assert.throws(() => decodePresence(new TextEncoder().encode('{bozuk')), PresenceError);
  assert.throws(() => decodePresence(new TextEncoder().encode('{"v":2,"c":1,"l":0,"s":null}')), PresenceError);
  assert.throws(() => decodePresence(new TextEncoder().encode('{"v":1,"c":-1,"l":0,"s":null}')), PresenceError);
  assert.throws(() => decodePresence(new Uint8Array(MAX_STATE_BYTES + 1)), PresenceError);
});

test('sanitizeState: bozuk alanlar boşa düşer, bilinmeyenler atılır, ad ve komut kırpılır', () => {
  const s = sanitizeState({
    name: '\u202eKötü\u0000 ad' + 'x'.repeat(100), cursor: [NaN, 1], space: 7, sel: { uids: ['ok', 'bad uid', 5] }, cmd: 'x'.repeat(99),
    view: [0, 0, -1, 2], locks: [['A', 1], ['A', 2], ['B', -1], 'x', ['C', 1.5]], follow: 'nope', email: 'a@b.c', secret: 1,
  });
  assert.equal(s.name.length, NAME_MAX); assert.ok(s.name.startsWith('Kötü ad'));
  assert.equal(s.cursor, null); assert.equal(s.space, ''); assert.deepEqual(s.sel, { uids: ['ok'] });
  assert.equal(s.cmd.length, 32); assert.equal(s.view, null); assert.deepEqual(s.locks, [['A', 1]]); assert.equal(s.follow, null);
  assert.equal('email' in s, false); assert.equal('secret' in s, false);
  assert.deepEqual(sanitizeState(null), emptyState());
  assert.deepEqual(sanitizeState({ sel: { n: 5, bbox: [2, 0, 1, 1] } }).sel, null, 'ters kutu reddedilir');
  assert.equal(cleanText('   ', 5), null);
});

test('binlerce UID seçiminde yalnız sınırlayıcı kutu ve adet gönderilir', () => {
  const few = Array.from({ length: SEL_UID_MAX }, (_, i) => ({ uid: 'U' + i, bbox: [i, 0, i + 1, 1] }));
  assert.deepEqual(summarizeSelection(few), { uids: few.map((e) => e.uid) });
  const many = Array.from({ length: 5000 }, (_, i) => ({ uid: 'U' + i, bbox: [i, -i, i + 1, 1] }));
  assert.deepEqual(summarizeSelection(many), { n: 5000, bbox: [0, -4999, 5000, 1] });
  assert.equal(summarizeSelection([]), null);

  const c = fakeClock();
  const sent = [];
  const p = createPresence({ peerId: P1, send: (b) => sent.push(b), now: c.now, timers: c.timers });
  p.setLocal({ sel: summarizeSelection(many) });
  const msg = decodePresence(sent.at(-1));
  assert.deepEqual(msg.state.sel, { n: 5000, bbox: [0, -4999, 5000, 1] });
  assert.ok(sent.at(-1).length < 512, 'ileti küçük kalır: ' + sent.at(-1).length);
  assert.ok(!new TextDecoder().decode(sent.at(-1)).includes('U4999'));
  // UID listesi doğrudan verilse bile SEL_UID_MAX'ta kırpılır
  p.setLocal({ sel: { uids: many.map((e) => e.uid) } });
  c.advance(1000);
  assert.equal(decodePresence(sent.at(-1)).state.sel.uids.length, SEL_UID_MAX);
  p.destroy();
});

test('yayın 10–20 Hz ile sınırlanır; ara güncellemeler birleşir, son durum gider', () => {
  for (const [hz, want] of [[5, MIN_HZ], [100, MAX_HZ], [undefined, DEFAULT_HZ], [12, 12]]) {
    const c = fakeClock();
    const sent = [];
    const p = createPresence({ peerId: P1, send: (b) => sent.push({ at: c.now(), m: decodePresence(b) }), hz, now: c.now, timers: c.timers });
    assert.equal(p.hz, want);
    // 1 saniye boyunca her milisaniye imleç güncellemesi (1000 Hz)
    for (let i = 0; i < 1000; i++) { p.setLocal({ cursor: [i, i] }); c.advance(1); }
    c.advance(200);
    assert.ok(sent.length <= want + 1, `${hz} Hz: ${sent.length} ileti > ${want + 1}`);
    assert.ok(sent.length >= want - 1, `${hz} Hz: ${sent.length} ileti çok az`);
    for (let i = 1; i < sent.length; i++) assert.ok(sent[i].at - sent[i - 1].at >= Math.ceil(1000 / want), 'aralık korunur');
    assert.deepEqual(sent.at(-1).m.state.cursor, [999, 999], 'son durum kaybolmaz');
    // saatler artan
    for (let i = 1; i < sent.length; i++) assert.ok(sent[i].m.clock > sent[i - 1].m.clock);
    p.destroy();
  }
});

test('değişmeyen durum yeniden gönderilmez; timeout/2 yenilemesi gider', () => {
  const c = fakeClock();
  const sent = [];
  const p = createPresence({ peerId: P1, send: (b) => sent.push(b), now: c.now, timers: c.timers });
  p.setLocal({ cursor: [1, 1] });
  p.setLocal({ cursor: [1, 1] });
  c.advance(500);
  assert.equal(sent.length, 1);
  c.advance(DEFAULT_TIMEOUT / 2);
  assert.equal(sent.length, 2, 'yenileme');
  p.destroy();
});

test('zaman aşımında eş düşer; yenileme gelen eş kalır', () => {
  const c = fakeClock();
  const ps = link(c, [P1, P2, P3]);
  const [a, b, cc] = [ps.get(P1), ps.get(P2), ps.get(P3)];
  const events = [];
  a.on('change', (e) => events.push(e));
  b.setLocal({ cursor: [5, 5] }); cc.setLocal({ cursor: [7, 7] });
  assert.deepEqual(a.peers().map((p) => p.peer), [P2, P3]);
  // P3 sessizleşir (sekme çöktü: BYE yok): zamanlayıcıları çalışır ama iletisi kimseye ulaşmaz
  ps.cut.add(P3);
  c.advance(DEFAULT_TIMEOUT - 1000);
  assert.ok(a.peers().some((p) => p.peer === P3), 'zaman aşımından önce düşmez');
  c.advance(2000);
  const peers = a.peers().map((p) => p.peer);
  assert.ok(peers.includes(P2), 'yenileme yapan eş kalır');
  assert.ok(!peers.includes(P3), 'sessiz eş düşer');
  assert.ok(events.some((e) => e.removed.includes(P3)));
  assert.ok(a.stats.dropped >= 1);
  for (const p of [a, b, cc]) p.destroy();
});

test('ayrılma iletisi (null durum) ve sağlayıcı ayrılması eşi hemen düşürür; gecikmiş eski ileti geri getirmez', () => {
  const c = fakeClock();
  const sentByB = [];
  const a = createPresence({ peerId: P1, send: () => {}, now: c.now, timers: c.timers });
  const b = createPresence({ peerId: P2, send: (x) => sentByB.push(x), now: c.now, timers: c.timers });
  b.setLocal({ cursor: [1, 2] });
  const old = sentByB.at(-1);
  a.receive(old, P2);
  assert.equal(a.peers().length, 1);
  b.destroy();
  a.receive(sentByB.at(-1), P2); // null durum
  assert.equal(a.peers().length, 0);
  a.receive(old, P2); // eski ileti yeniden oynatılır
  assert.equal(a.peers().length, 0, 'eski saatli ileti eşi geri getirmez');
  assert.ok(a.stats.stale >= 1);
  // sağlayıcı ayrılma bildirimi
  const c3 = createPresence({ peerId: P3, send: (x) => a.receive(x, P3), now: c.now, timers: c.timers });
  c3.setLocal({ cursor: [3, 3] });
  assert.equal(a.peers().length, 1);
  assert.equal(a.removePeer(P3), true);
  assert.equal(a.peers().length, 0);
  assert.equal(a.removePeer(P3), false);
  // kendi kimliğiyle ve geçersiz kimlikle gelen ileti yok sayılır
  assert.equal(a.receive(old, P1), false);
  assert.equal(a.receive(old, 'x'), false);
  a.destroy(); c3.destroy();
});

test('yumuşak kilit tablosu: talep, bırakma, belirlenimci kazanan, tutarlılık', () => {
  const c = fakeClock();
  const ps = link(c, [P1, P2, P3]);
  const [a, b, d] = [ps.get(P1), ps.get(P2), ps.get(P3)];
  a.claimLocks(['L1', 'L2']);
  c.advance(100);
  assert.deepEqual(b.lockedByOthers(['L1', 'L2', 'L9']).map((x) => [x.uid, x.peer]), [['L1', P1], ['L2', P1]]);
  assert.deepEqual(a.lockedByOthers(['L1']), [], 'kendi kilidimiz bize engel değil');
  // B aynı nesneyi sonradan ister: Lamport saati A'nınkinden büyük → A kazanır
  b.claimLocks(['L2', 'L3']);
  c.advance(100);
  for (const p of [a, b, d]) {
    const tb = p.lockTable();
    assert.equal(tb.get('L2').peer, P1, 'önce talep eden kazanır');
    assert.equal(tb.get('L2').contenders, 2);
    assert.equal(tb.get('L3').peer, P2);
  }
  assert.deepEqual(d.contested().map((x) => x.uid), ['L2']);
  // A bırakır → L2 B'ye geçer
  a.releaseLocks();
  c.advance(100);
  for (const p of [a, b, d]) assert.equal(p.lockTable().get('L2').peer, P2);
  assert.equal(d.lockTable().has('L1'), false);
  // zaten tutulan UID'nin since'i korunur
  const before = new Map(b.getLocal().locks).get('L3');
  b.claimLocks(['L3', 'L4']);
  assert.equal(new Map(b.getLocal().locks).get('L3'), before);
  // eşzamanlı talep (aynı Lamport): küçük eş kimliği kazanır, her eşte aynı
  const c2 = fakeClock();
  const q = link(c2, [P2, P1, P3]);
  q.get(P2).claimLocks(['Z']); q.get(P1).claimLocks(['Z']);
  // iki talep de since=1 olabilir (eşzamanlı) ya da P1 sonra gördüğü için 2 alır; her iki durumda tablo her eşte aynı
  c2.advance(200);
  const winners = [...q.values()].map((p) => p.lockTable().get('Z').peer);
  assert.equal(new Set(winners).size, 1, 'kazanan her eşte aynı: ' + winners);
  assert.equal(lockBefore({ since: 1, peer: P1 }, { since: 1, peer: P2 }), true);
  assert.equal(lockBefore({ since: 2, peer: P1 }, { since: 1, peer: P2 }), false);
  // eş düşünce kilitleri de düşer
  q.get(P3).claimLocks(['Y']);
  c2.advance(100);
  assert.equal(q.get(P1).lockTable().get('Y').peer, P3);
  q.get(P1).removePeer(P3);
  assert.equal(q.get(P1).lockTable().has('Y'), false);
  for (const p of [a, b, d, ...q.values()]) p.destroy();
});

test('yumuşak kilit: LOCK_MAX aşan talep kilit oluşturmaz', () => {
  const c = fakeClock();
  const p = createPresence({ peerId: P1, send: () => {}, now: c.now, timers: c.timers });
  p.claimLocks(['A']);
  const r = p.claimLocks(Array.from({ length: LOCK_MAX + 1 }, (_, i) => 'K' + i));
  assert.deepEqual(r, { claimed: 0, tooMany: true });
  assert.equal(p.getLocal().locks.length, 0);
  assert.equal(p.claimLocks(['A', 'B', 'bad uid']).claimed, 2);
  p.destroy();
});

test('görünen ad varsayılan olarak takma addır; ad yalnız bellekte, destroy ile silinir', () => {
  const c = fakeClock();
  const sent = [];
  const p = createPresence({ peerId: P1, send: (b) => sent.push(b), now: c.now, timers: c.timers });
  p.setLocal({ cursor: [0, 0] });
  assert.equal(decodePresence(sent.at(-1)).state.name, null, 'varsayılan ad gönderilmez');
  assert.equal(pseudonymCode(P3), 'AAAA');
  assert.equal(pseudonymCode('bozuk'), '????');
  assert.ok(PEER_COLORS.includes(peerColor(P1)));
  assert.equal(peerColor(P1), peerColor(P1));
  p.setName('  Mehmet  ');
  c.advance(200);
  assert.equal(decodePresence(sent.at(-1)).state.name, 'Mehmet');
  p.setName('');
  c.advance(200);
  assert.equal(decodePresence(sent.at(-1)).state.name, null);
  p.setName('Mehmet');
  p.destroy();
  assert.equal(p.getLocal().name, null, 'oturum bitince ad unutulur');
  assert.equal(decodePresence(sent.at(-1)).state, null, 'ayrılma iletisi adı taşımaz');
});

test('varlık verisi kalıcı tutulmaz: depolama API’lerine dokunulmaz, kaynakta depolama çağrısı yok', () => {
  const touched = [];
  const traps = ['localStorage', 'sessionStorage', 'indexedDB'];
  const saved = traps.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  for (const k of traps) Object.defineProperty(globalThis, k, { configurable: true, get() { touched.push(k); return undefined; } });
  try {
    const c = fakeClock();
    const ps = link(c, [P1, P2]);
    ps.get(P1).setName('Ayşe'); ps.get(P1).setLocal({ cursor: [1, 1], sel: { uids: ['A'] }, cmd: 'line', view: [0, 0, 1, 1] });
    ps.get(P2).claimLocks(['A']);
    c.advance(DEFAULT_TIMEOUT * 2);
    ps.get(P2).peers(); ps.get(P2).lockTable();
    for (const p of ps.values()) p.destroy();
  } finally {
    for (const [k, d] of saved) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
  assert.deepEqual(touched, []);
  for (const f of ['src/collab/presence.js', 'src/ext/collabview.js']) {
    const src = readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '');
    assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|histstore|savePrefs|writeFile|registerSysvar/, f);
  }
});

test('MAX_PEERS aşan yeni eş yok sayılır; bozuk ileti sayılır ve durumu bozmaz', () => {
  const c = fakeClock();
  const p = createPresence({ peerId: P1, send: () => {}, now: c.now, timers: c.timers });
  const msg = encodePresence({ clock: 1, lamport: 0, state: { cursor: [1, 1] } });
  for (let i = 0; i < MAX_PEERS + 5; i++) p.receive(msg, (0x1000000000000000 + i * 7919).toString(16).padStart(16, '0'));
  assert.equal(p.peers().length, MAX_PEERS);
  p.receive(new Uint8Array([1, 2, 3]), P2);
  assert.ok(p.stats.rejected >= 6);
  p.destroy();
});

test('connectPresence: şifreli sağlayıcı üzerinden imleç, katılımda duyuru, ayrılınca düşme', async () => {
  const keys = await deriveRoomKeys(generateRoomSecret(), generateRoomId());
  const hub = createMemoryHub();
  const pa = createSyncProvider({ doc: createCrdtDoc(), transport: hub.connect(), keys, heartbeat: 0 });
  const pb = createSyncProvider({ doc: createCrdtDoc(), transport: hub.connect(), keys, heartbeat: 0 });
  const plain = [];
  hub.tap((bytes) => plain.push(new TextDecoder('utf-8', { fatal: false }).decode(bytes)));
  const a = connectPresence(pa), b = connectPresence(pb);
  a.setName('GizliAd');
  a.setLocal({ cursor: [12.5, 7], cmd: 'move' });
  const until = async (fn, label) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > 5000) throw new Error(label); await new Promise((r) => setTimeout(r, 5)); } };
  await until(() => b.get(pa.peerId)?.cursor?.[0] === 12.5, 'imleç');
  assert.equal(b.get(pa.peerId).cmd, 'move');
  assert.equal(b.get(pa.peerId).name, 'GizliAd');
  assert.ok(!plain.some((s) => s.includes('GizliAd')), 'aktarımda düz metin ad görünmez (uçtan uca şifreli)');
  await until(() => a.peers().length === 1, 'katılım duyurusu');
  await pb.destroy();
  b.detach();
  await until(() => a.peers().length === 0, 'ayrılma');
  a.detach();
  await pa.destroy();
  assert.throws(() => connectPresence({}), TypeError);
});

// ---------------------------------------------------------------- arayüz (src/ext/collabview.js) — DOM'suz sahte ana makine

const view = await import('../src/ext/collabview.js');

function fakeHost() {
  const msgs = [];
  const zooms = [];
  const r = {
    view: { cx: 0, cy: 0, s: 1 }, W: 800, H: 600, layout: null, overlay: null,
    toScreen(x, y) { const v = this.view; return [(x - v.cx) * v.s + this.W / 2, this.H / 2 - (y - v.cy) * v.s]; },
    zoomBox(b) { zooms.push(b); const s = Math.min(this.W / (b[2] - b[0]), this.H / (b[3] - b[1])); this.view = { cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, s }; },
    requestOverlay() {}, request() {},
  };
  const items = new Map();
  const ed = { sel: new Set(), doc: { items }, tool: null, drag: null };
  const docListeners = [];
  const app = { message: (m, err) => msgs.push([m, !!err]) };
  return { app, editor: ed, renderer: r, get doc() { return ed.doc; }, modelDoc: { on: (fn) => docListeners.push(fn) }, msgs, zooms, items };
}
function fakeCtx() {
  const texts = [], rects = [];
  return {
    texts, rects, font: '', fillStyle: '', strokeStyle: '', lineWidth: 1,
    save() {}, restore() {}, setLineDash() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {},
    strokeRect(...a) { rects.push(a); }, fillRect() {}, fillText(s) { texts.push(s); }, measureText(s) { return { width: s.length * 6 }; },
  };
}
/** Sahte sağlayıcı: B (arayüz) ↔ A (saf presence) doğrudan bağlı */
function fakePair(c) {
  const ls = new Map();
  const provB = {
    peerId: P2,
    on(n, cb) { if (!ls.has(n)) ls.set(n, new Set()); ls.get(n).add(cb); return () => ls.get(n).delete(cb); },
    sendAwareness(b) { a.receive(b, P2); },
  };
  const emit = (n, ...x) => { for (const cb of ls.get(n) || []) cb(...x); };
  const a = createPresence({ peerId: P1, send: (b) => emit('awareness', b, P1), now: c.now, timers: c.timers });
  return { a, provB, emit };
}

test('arayüz: uzak imleç, takma ad ve komut çizilir; farklı alandaki eş çizilmez', () => {
  const c = fakeClock();
  const H = fakeHost();
  const { a, provB } = fakePair(c);
  const pv = view.attachPresence(provB, { host: H, now: c.now, timers: c.timers });
  assert.equal(view.activePresence(), pv);
  a.setLocal({ cursor: [10, 20], cmd: 'line', space: '' });
  let ctx = fakeCtx();
  assert.equal(view.drawPresence(ctx, H.renderer, pv, H), 1);
  assert.ok(ctx.texts.some((s) => s.includes('Katılımcı 1111') && s.includes('LINE')), ctx.texts.join('|'));
  // gerçek ad yalnız eş girerse görünür
  a.setName('Zeynep'); c.advance(200);
  ctx = fakeCtx(); view.drawPresence(ctx, H.renderer, pv, H);
  assert.ok(ctx.texts.some((s) => s.startsWith('Zeynep')));
  // farklı alan (pafta)
  a.setLocal({ space: 'Pafta1' }); c.advance(200);
  assert.equal(view.drawPresence(fakeCtx(), H.renderer, pv, H), 0);
  // yerel imleç A'ya ulaşır (UID ile, hız sınırlı)
  H.app.onCursor([3, 4]);
  c.advance(200);
  assert.deepEqual(a.get(P2).cursor, [3, 4]);
  pv.detach();
  assert.equal(view.activePresence(), null);
  a.destroy();
});

test('arayüz: büyük seçim yalnız kutu olarak gider; UID seçimi karşı tarafta kutularla çizilir', () => {
  const c = fakeClock();
  const H = fakeHost();
  const { a, provB } = fakePair(c);
  for (let i = 0; i < 3000; i++) H.items.set(i, { id: i, e: { uid: 'U' + i }, bbox: [i, 0, i + 1, 1] });
  const pv = view.attachPresence(provB, { host: H, now: c.now, timers: c.timers });
  for (let i = 0; i < 3000; i++) H.editor.sel.add(i);
  H.app.onSelection();
  c.advance(200);
  assert.deepEqual(a.get(P2).sel, { n: 3000, bbox: [0, 0, 3000, 1] });
  H.editor.sel.clear(); H.editor.sel.add(5); H.editor.sel.add(6);
  H.app.onSelection(); c.advance(200);
  assert.deepEqual(a.get(P2).sel, { uids: ['U5', 'U6'] });
  // A'nın UID seçimi B'de kutularla çizilir
  a.setLocal({ sel: { uids: ['U7', 'U8', 'YOK'] } });
  const ctx = fakeCtx();
  view.drawPresence(ctx, H.renderer, pv, H);
  assert.equal(ctx.rects.length, 2, 'bilinmeyen UID atlanır');
  // A'nın özet seçimi
  a.setLocal({ sel: { n: 9000, bbox: [0, 0, 5, 5] } }); c.advance(200);
  const ctx2 = fakeCtx(); view.drawPresence(ctx2, H.renderer, pv, H);
  assert.ok(ctx2.texts.some((s) => s.includes('9000')));
  pv.detach(); a.destroy();
});

test('arayüz: yumuşak kilit — başkasının düzenlediği nesnede uyarı, kendi komutumuzda talep', () => {
  const c = fakeClock();
  const H = fakeHost();
  const { a, provB } = fakePair(c);
  H.items.set(1, { id: 1, e: { uid: 'K1' }, bbox: [0, 0, 1, 1] });
  H.items.set(2, { id: 2, e: { uid: 'K2' }, bbox: [2, 0, 3, 1] });
  const pv = view.attachPresence(provB, { host: H, now: c.now, timers: c.timers });
  a.claimLocks(['K1']);
  // B: K1 + K2 seçili, MOVE komutu
  H.editor.sel.add(1); H.editor.sel.add(2); H.editor.tool = { name: 'move' };
  H.app.onTool('move');
  c.advance(200);
  const warn = H.msgs.filter(([m]) => m.includes('yumuşak kilit'));
  assert.equal(warn.length, 1, 'uyarı bir kez');
  assert.ok(warn[0][0].includes('Katılımcı 1111'));
  // B'nin talebi A'ya gider: K2 B'nin, K1 A'nın (önce talep eden)
  assert.equal(a.lockTable().get('K2').peer, P2);
  assert.equal(a.lockTable().get('K1').peer, P1);
  assert.deepEqual(a.lockedByOthers(['K2']).map((x) => x.peer), [P2]);
  // imleç hareketleri uyarıyı yinelemez
  H.app.onCursor([1, 1]); H.app.onCursor([2, 2]);
  assert.equal(H.msgs.filter(([m]) => m.includes('yumuşak kilit')).length, 1);
  // A'nın kilidi B'de kesikli kutuyla çizilir
  const ctx = fakeCtx(); view.drawPresence(ctx, H.renderer, pv, H);
  assert.ok(ctx.rects.length >= 1);
  // komut bitti → kilit bırakılır
  H.editor.tool = null; H.app.onTool(null); c.advance(200);
  assert.equal(a.lockTable().has('K2'), false);
  // tutamaç sürükleme de kilitler
  H.editor.drag = { kind: 'grip', grip: { id: 2 } }; H.app.onCursor([0, 0]); c.advance(200);
  assert.equal(a.lockTable().get('K2')?.peer, P2);
  H.editor.drag = null; H.app.onCursor([0, 0]); c.advance(200);
  assert.equal(a.lockTable().has('K2'), false);
  pv.detach(); a.destroy();
});

test('arayüz: görünüm takibi — izlenen eşin görünümü uygulanır, kullanıcı kaydırınca takip biter', () => {
  const c = fakeClock();
  const H = fakeHost();
  const { a, provB } = fakePair(c);
  const pv = view.attachPresence(provB, { host: H, now: c.now, timers: c.timers });
  a.setLocal({ cursor: [0, 0], view: [100, 50, 40, 30] });
  assert.equal(pv.follow(P1), true);
  assert.deepEqual(H.zooms.at(-1), [60, 20, 140, 80]);
  assert.equal(a.get(P2)?.follow ?? null, null, 'henüz gönderilmedi (hız sınırı)');
  c.advance(200);
  assert.equal(a.get(P2).follow, P1, 'izleme bilgisi eşe gider');
  // A kaydırır → B izler
  a.setLocal({ view: [200, 50, 40, 30] }); c.advance(200);
  assert.deepEqual(H.zooms.at(-1), [160, 20, 240, 80]);
  // B'nin çizimi: görünüm değişmedi → takip sürer, görünüm A'ya yayınlanır
  pv.onRender(fakeCtx(), H.renderer);
  assert.equal(pv.following, P1);
  // B kullanıcısı kaydırır → takip biter
  H.renderer.view = { ...H.renderer.view, cx: H.renderer.view.cx + 5 };
  pv.onRender(fakeCtx(), H.renderer);
  assert.equal(pv.following, null);
  assert.ok(H.msgs.some(([m]) => m.includes('takibi bırakıldı')));
  // bilinmeyen eş izlenemez
  assert.equal(pv.follow(P3), false);
  // izlenen eş ayrılınca takip biter
  pv.follow(P1);
  a.destroy();
  assert.equal(pv.following, null);
  pv.detach();
});

test('arayüz: görünen ad yalnız bellekte; yeni oturum öncekini kapatır ve adı taşımaz', () => {
  const c = fakeClock();
  const H = fakeHost();
  const p1 = fakePair(c);
  const pv = view.attachPresence(p1.provB, { host: H, now: c.now, timers: c.timers });
  assert.equal(pv.presence.getLocal().name, null, 'varsayılan: takma ad');
  assert.equal(view.peerLabel(P2, null), 'Katılımcı 2222');
  pv.setName('Ali Veli');
  c.advance(200);
  assert.equal(p1.a.get(P2).name, 'Ali Veli');
  const p2 = fakePair(c);
  const pv2 = view.attachPresence(p2.provB, { host: H, now: c.now, timers: c.timers });
  assert.equal(pv.presence.closed, true, 'önceki oturum kapandı');
  assert.equal(p1.a.get(P2), null, 'önceki oturumda ayrılma iletisi gitti');
  assert.equal(pv2.presence.getLocal().name, null, 'ad yeni oturuma taşınmaz');
  pv2.detach();
  assert.equal(pv2.presence.getLocal().name, null);
  p1.a.destroy(); p2.a.destroy();
});

test('arayüz yardımcıları: görünüm kutusu, alan, kilit adayları', () => {
  assert.deepEqual(view.viewBox([0, 0, 2, 1]), [-2, -1, 2, 1]);
  assert.equal(view.viewBox(null), null);
  assert.deepEqual(view.viewOf({ view: { cx: 1, cy: 2, s: 2 }, W: 100, H: 50 }), [1, 2, 25, 12.5]);
  assert.equal(view.viewOf({ view: { cx: 0, cy: 0, s: 0 }, W: 1, H: 1 }), null);
  assert.equal(view.currentSpace({ renderer: { layout: { name: 'A3' } } }), 'A3');
  assert.equal(view.currentSpace({ renderer: {} }), '');
  const H = fakeHost();
  for (let i = 0; i <= LOCK_MAX; i++) { H.items.set(i, { e: { uid: 'Q' + i }, bbox: [0, 0, 1, 1] }); H.editor.sel.add(i); }
  H.editor.tool = { name: 'move' };
  assert.deepEqual(view.lockCandidates(H), [], 'LOCK_MAX aşan seçim kilitlenmez');
  H.editor.sel.clear(); H.editor.sel.add(3);
  assert.deepEqual(view.lockCandidates(H), ['Q3']);
  H.editor.tool = { name: 'lispask' };
  assert.deepEqual(view.lockCandidates(H), []);
  assert.deepEqual(view.localSnapshot(H).sel, { uids: ['Q3'] });
});
