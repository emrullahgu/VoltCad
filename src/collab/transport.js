// Ortak çalışma aktarım soyutlaması ve eşitleme sağlayıcısı — saf mantık, DOM yok. Ayrıntı: docs/features/collab-transport.md
//
// Aktarım (transport) yalnız opak baytları taşır; içeriği göremez (her çerçeve crypto.js ile uçtan uca şifrelidir):
//   { kind: 'bc' | 'memory' | 'lan' | …,
//     send(bytes: Uint8Array): void            herkese yayın (aktarım kendi gönderdiğini geri VERMEZ)
//     onMessage(cb(bytes)): () => void         gelen çerçeve
//     onStatus?(cb(status)): () => void        'open' | 'closed' | 'error'
//     close(): void }
// Bu dalgadaki aktarımlar: transport-bc.js (aynı makine, BroadcastChannel) ve createMemoryHub (sınama / benzetici).
// LAN aktarıcısı (collab-lan-host, 4E) aynı arayüzü uygular ve ağ çıkışını çıkış kapısından (registerEgressTarget +
// egressSend, lan:true) geçirir. BroadcastChannel ve bellek aktarımı veriyi makineden ÇIKARMAZ.
//
// Sağlayıcı (createSyncProvider): CRDT belgesini (crdt-adapter.js arkasında) aktarıma bağlar.
//   katılım: HELLO + STEP1(durum vektörü) yayınlanır; her eş STEP2(eksik fark, yalnız soran eşe) + kendi STEP1'iyle yanıtlar
//   yerel değişiklik: UPDATE yayınlanır; uzaktan gelen güncelleme sağlayıcının origin'iyle uygulanır (yansıma döngüsü yok)
//   1 MiB'ı aşan ileti protocol.js splitMessage ile parçalanır; alıcı birleştirir.
//   canlılık: her eş heartbeat aralığında PING yayınlar; peerTimeout boyunca sesi çıkmayan eş düşer (BYE gelmese de).
//   Doğrulanamayan / yinelenen / bozuk çerçeve SESSİZCE atılır ve sayılır (stats.rejected), olay olarak bildirilir;
//   aktarımı ya da belgeyi bozmaz. Sırlar hiçbir zaman günlüğe yazılmaz (protocol.js safeLogger).
import { t } from '../i18n.js';
import { crdt as defaultAdapter } from './crdt-adapter.js';
import { createSealer, createOpener, CollabCryptoError, FRAME_OVERHEAD } from './crypto.js';
import { MSG, BROADCAST, MAX_CHUNK, encodeMessage, decodeMessage, splitMessage, createReassembler, newPeerId, safeLogger, ProtocolError } from './protocol.js';

/** Aktarım nesnesi arayüze uyuyor mu */
export function isTransport(tr) {
  return !!tr && typeof tr.send === 'function' && typeof tr.onMessage === 'function' && typeof tr.close === 'function';
}

/**
 * Bellek içi yayın göbeği (sınama ve deterministik benzetici için). hub.connect() → aktarım. Teslim varsayılan olarak
 * mikro görevde (eşzamansız, sıralı); opts.sync: true anında teslim. hub.tap(cb): göbekten geçen her çerçeveyi görür
 * (saldırgan / dinleyici benzetimi). hub.inject(bytes, except?): göbeğe dışarıdan çerçeve sokar.
 */
export function createMemoryHub({ sync = false } = {}) {
  const ports = new Set();
  const taps = new Set();
  const deliver = (from, bytes) => {
    for (const fn of taps) { try { fn(bytes, from); } catch { /* yok say */ } }
    for (const p of ports) if (p !== from) for (const cb of p.listeners) { try { cb(bytes.slice()); } catch { /* alıcı hatası göbeği bozmaz */ } }
  };
  const post = (from, bytes) => (sync ? deliver(from, bytes) : queueMicrotask(() => deliver(from, bytes)));
  return {
    connect() {
      const port = { listeners: new Set(), status: new Set(), open: true };
      ports.add(port);
      return {
        kind: 'memory',
        send(bytes) { if (port.open) post(port, bytes.slice()); },
        onMessage(cb) { port.listeners.add(cb); return () => port.listeners.delete(cb); },
        onStatus(cb) { port.status.add(cb); return () => port.status.delete(cb); },
        close() { if (!port.open) return; port.open = false; ports.delete(port); for (const cb of port.status) { try { cb('closed'); } catch { /* yok say */ } } },
      };
    },
    tap(cb) { taps.add(cb); return () => taps.delete(cb); },
    inject(bytes, except = null) { post(except, bytes.slice()); },
    size: () => ports.size,
  };
}

/**
 * Canlılık iletisi aralığı (ms) ve varsayılan eş zaman aşımı katsayısı (6 × 15 s = 90 s) — kendi değerimiz, standart
 * değeri değildir. Katsayı geniş tutuldu: tarayıcılar arka plandaki sekmenin zamanlayıcılarını dakikada bire kadar
 * seyreltebilir (Chrome "intensive throttling"; **doğrulanmalı**), arka plandaki eş yanlışlıkla düşmesin.
 */
export const DEFAULT_HEARTBEAT = 15000;
export const PEER_TIMEOUT_FACTOR = 6;

/**
 * Eşitleme sağlayıcısı.
 *   doc        CRDT belgesi (createCrdtDoc)
 *   transport  aktarım (isTransport)
 *   keys       deriveRoomKeys(sır, oda) çıktısı
 *   adapter    crdt-adapter (varsayılan Yjs 13 adaptörü)
 *   peerId     eş kimliği (varsayılan rastgele)
 *   maxChunk   parçalama eşiği (bayt, varsayılan 1 MiB): hiçbir şifreli çerçeve bunu aşmaz
 *   logger     {debug, info, warn, error} — safeLogger ile sarılır; sırlar asla yazılmaz
 *   secrets    karartılacak ek dizgiler (ör. oda sırrı; sağlayıcı sırrı tutmaz ama çağıranın günlüğü için)
 *   heartbeat  canlılık iletisi (PING) aralığı, ms (varsayılan 15 000; 0 → zamanlayıcı yok, yalnız elle sweepPeers)
 *   peerTimeout bu süre boyunca hiçbir doğrulanmış çerçeve göndermeyen eş düşer ('peer' leave), ms (varsayılan 6 × heartbeat)
 *   now, timers sınama için saat ve {setInterval, clearInterval}
 * Eş listesi BYE'a bağlı değildir: sekme kapanırken (pagehide) eşzamansız şifreleme bitmeyebilir, BYE hiç gitmeyebilir.
 * Bu yüzden her eş heartbeat aralığında PING yayınlar; peerTimeout boyunca sesi çıkmayan eş listeden düşer.
 * Dönüş: {peerId, origin, peers(), synced, stats, on(ad, cb), sendAwareness(bytes), resync(), sweepPeers(), flush(), destroy()}
 * Olaylar: 'synced' (en az bir eşten STEP2 alındı), 'peer' ({peer, kind: 'join'|'leave'}), 'awareness' (bytes, peer),
 *          'rejected' ({code}), 'error' (Error), 'update' (ham güncelleme, peer)
 */
export function createSyncProvider({ doc, transport, keys, adapter = defaultAdapter, peerId = newPeerId(), maxChunk = MAX_CHUNK, logger = null, secrets = [], reassembler = null,
  heartbeat = DEFAULT_HEARTBEAT, peerTimeout = null, now = () => Date.now(), timers = globalThis } = {}) {
  if (!doc) throw new TypeError(t('Ortak çalışma: CRDT belgesi gerekli'));
  if (!isTransport(transport)) throw new TypeError(t('Ortak çalışma: geçersiz aktarım'));
  const A = adapter;
  const log = safeLogger(logger, secrets);
  const sealer = createSealer(keys);
  const opener = createOpener(keys);
  const rasm = reassembler || createReassembler();
  const origin = Object.freeze({ collabProvider: peerId });
  const listeners = new Map();
  const peers = new Map(); // eş → son görülme (now())
  const timeoutMs = peerTimeout ?? PEER_TIMEOUT_FACTOR * (heartbeat || DEFAULT_HEARTBEAT);
  const stats = { framesSent: 0, framesReceived: 0, bytesSent: 0, bytesReceived: 0, chunked: 0, rejected: { AUTH: 0, REPLAY: 0, FORMAT: 0, CHUNK: 0, TOO_LARGE: 0, OTHER: 0 } };
  let synced = false, closed = false, msgSeq = 0;
  let sendChain = Promise.resolve(), recvChain = Promise.resolve();

  const emit = (name, ...args) => { for (const cb of listeners.get(name) || []) { try { cb(...args); } catch (err) { log.warn('collab olay işleyicisi', err); } } };

  // gönderim: şifreleme eşzamansızdır; zincir iletilerin sırasını (ve IV sayaç sırasını) korur
  function sendMsg(type, payload, to = BROADCAST) {
    if (closed) return sendChain;
    let parts;
    try {
      // eşik şifreli ÇERÇEVEYE uygulanır: düz metin sınırı = maxChunk − çerçeve ek yükü
      parts = splitMessage(encodeMessage({ type, from: peerId, to, payload }), { from: peerId, to, id: ++msgSeq, max: maxChunk - FRAME_OVERHEAD });
    } catch (err) {
      stats.rejected[err?.code === 'TOO_LARGE' ? 'TOO_LARGE' : 'OTHER']++;
      emit('error', err);
      return sendChain;
    }
    if (parts.length > 1) stats.chunked++;
    sendChain = sendChain.then(async () => {
      for (const p of parts) {
        if (closed && type !== MSG.BYE) return;
        const frame = await sealer.seal(p);
        stats.framesSent++; stats.bytesSent += frame.length;
        try { transport.send(frame); } catch (err) { log.warn('collab gönderim', err); emit('error', err); return; }
      }
    }).catch((err) => { log.error('collab şifreleme', err); emit('error', err); });
    return sendChain;
  }

  function seen(peer) {
    if (peer === peerId) return;
    const isNew = !peers.has(peer);
    peers.set(peer, now());
    if (isNew) emit('peer', { peer, kind: 'join' });
  }
  function leave(peer) {
    if (peers.delete(peer)) emit('peer', { peer, kind: 'leave' });
    rasm.dropPeer(peer);
  }
  /** peerTimeout boyunca sesi çıkmayan eşleri düşürür ('peer' leave olayı) */
  function sweepPeers() {
    const lim = now() - timeoutMs;
    for (const [peer, at] of [...peers]) if (at < lim) leave(peer);
  }

  function handle(m) {
    if (m.to !== BROADCAST && m.to !== peerId) return; // başka eşe yönelik
    if (m.from === peerId) return; // kendi iletimiz (aynı eş kimliğiyle ikinci sekme olmamalı)
    if (m.type === MSG.CHUNK) {
      const whole = rasm.push(m);
      if (!whole) return;
      const inner = decodeMessage(whole);
      // iç içe parça ve başka eş adına birleştirilmiş ileti kabul edilmez
      if (inner.type === MSG.CHUNK || inner.from !== m.from) throw new ProtocolError('CHUNK', t('Ortak çalışma: tutarsız parça'));
      handle(inner);
      return;
    }
    seen(m.from);
    switch (m.type) {
      case MSG.HELLO:
      case MSG.STEP1: {
        // soran eşe eksik farkı gönder; HELLO ise kendi durumumuzu da sor (o bizden yeni olabilir)
        const diff = A.encodeState(doc, m.payload.length ? m.payload : undefined);
        sendMsg(MSG.STEP2, diff, m.from);
        if (m.type === MSG.HELLO) sendMsg(MSG.STEP1, A.stateVector(doc), m.from);
        break;
      }
      case MSG.STEP2:
      case MSG.UPDATE:
        A.applyUpdate(doc, m.payload.slice(), origin);
        emit('update', m.payload, m.from);
        if (m.type === MSG.STEP2 && !synced) { synced = true; emit('synced'); }
        break;
      case MSG.AWARENESS:
        emit('awareness', m.payload.slice(), m.from);
        break;
      case MSG.BYE:
        leave(m.from);
        break;
      case MSG.PING: // yalnız canlılık: seen() yukarıda çağrıldı
        break;
      default: break;
    }
  }

  function reject(err) {
    const code = err instanceof CollabCryptoError || err instanceof ProtocolError ? err.code : 'OTHER';
    const k = code in stats.rejected ? code : 'OTHER';
    stats.rejected[k]++;
    log.debug('collab çerçeve reddedildi', k);
    emit('rejected', { code: k });
  }

  const offMsg = transport.onMessage((bytes) => {
    if (closed) return;
    const frame = bytes instanceof Uint8Array ? bytes : bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : null;
    if (!frame) { reject(new ProtocolError('FORMAT', '')); return; }
    stats.framesReceived++; stats.bytesReceived += frame.length;
    // çözme eşzamansız; zincir gelen sırayı korur (parçalar ve nedensellik)
    recvChain = recvChain.then(async () => {
      let opened;
      try { opened = await opener.open(frame); } catch (err) { reject(err); return; }
      if (closed) return;
      sweepPeers();
      try { handle(decodeMessage(opened.plaintext)); } catch (err) {
        if (err instanceof ProtocolError) reject(err);
        else { stats.rejected.OTHER++; log.warn('collab ileti işlenemedi', err); emit('error', err); }
      }
    });
  });
  const offStatus = transport.onStatus ? transport.onStatus((s) => { if (s === 'open') hello(); emit('status', s); }) : () => {};

  const offUpdate = A.onUpdate(doc, (update, o) => {
    if (closed || o === origin) return; // uzaktan uygulananı geri yansıtma
    sendMsg(MSG.UPDATE, update);
  });

  function hello() { sendMsg(MSG.HELLO, A.stateVector(doc)); }
  hello();
  let tick = null;
  if (heartbeat > 0 && typeof timers?.setInterval === 'function') {
    tick = timers.setInterval(() => { if (closed) return; sweepPeers(); sendMsg(MSG.PING, new Uint8Array(0)); }, heartbeat);
    tick?.unref?.(); // Node: açık zamanlayıcı süreci ayakta tutmasın
  }

  return {
    peerId, origin, stats, kind: transport.kind || 'unknown',
    get synced() { return synced; },
    peers: () => { sweepPeers(); return [...peers.keys()]; },
    sweepPeers,
    on(name, cb) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(cb); return () => listeners.get(name)?.delete(cb); },
    /** Varlık bilgisi (collab-presence) için opak bayt yayını; KALICI tutulmaz */
    sendAwareness(bytes) { if (!(bytes instanceof Uint8Array)) throw new TypeError(t('Ortak çalışma: ileti yükü ikili olmalı')); return sendMsg(MSG.AWARENESS, bytes); },
    /** Eşitlemeyi yeniden iste (ör. yeniden bağlanınca) */
    resync() { hello(); return sendChain; },
    /** Bekleyen gönderim ve alımların bitmesini bekler */
    async flush() { await sendChain; await recvChain; },
    async destroy() {
      if (closed) return;
      await sendMsg(MSG.BYE, new Uint8Array(0));
      closed = true;
      if (tick != null) { try { timers.clearInterval(tick); } catch { /* yok say */ } }
      offUpdate(); offMsg?.(); offStatus?.();
      rasm.clear?.();
      try { transport.close(); } catch { /* yok say */ }
      listeners.clear();
    },
  };
}
