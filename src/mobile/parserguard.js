// Ayrıştırma işçisi koruyucusu (Dalga 4C — mobil-bellek). Saf mantık: DOM yok, t() yok; Worker üreteci dışarıdan verilir.
// Arayüz bağlantısı: src/ext/mobilperf.js · İşçi tarafı: src/parser.worker.js (`reclaim` bayrağı, `idle` iletisi)
// Test: tests/mobile-budget.test.js
//
// Neden: libredwg WASM belleği (WebAssembly.Memory) büyür ama küçülmez. Ayrıştırma bittikten sonra işçi yaşamaya
// devam ederse dosya boyutunun onlarca katı bellek, uygulama kapanana dek tutulur. Telefonda bu, tarayıcı sekmesinin
// sistem tarafından sonlandırılmasına yol açar. Çözüm: işçi ayrıştırmayı (ve varsa geometri akışını) bitirince
// `{idle: true, id}` bildirir; koruyucu o andan sonra işçiye yeni bir iş göndermediyse işçiyi `terminate()` ile
// sonlandırır. Sonraki açılışta yeni bir işçi kendiliğinden kurulur (çağıran taraf hiçbir şey fark etmez).
//
// Sonlandırma ana iş parçacığından yapılır (işçi kendini `self.close()` ile kapatmaz). Böylece "işçi kapanırken yola
// çıkmış yeni istek kaybolur" yarışı oluşmaz: koruyucu, `idle` iletisindeki kimlikten sonra işçiye bir şey gönderdiyse
// sonlandırmaz; o yeni iş kendi `idle` iletisini gönderir.
//
// Ayrıca açılıştan ÖNCE bütçe kararı (src/mobile/budget.js decide) için bir kanca sunar: `beforeParse(msg)` bir söz
// (Promise) döndürür; `{proceed: false, error}` dönerse ileti işçiye hiç gitmez ve çağırana `{id, ok: false, error}`
// yanıtı verilir (ana iş parçacığı bunu her zamanki hata yolu gibi gösterir).

/**
 * Ayrıştırma isteği mi? (önden yükleme `{id: 0}` ve geometri durdurma `{geomStop}` değildir)
 * @param {any} msg
 */
export function isParseRequest(msg) {
  return !!msg && typeof msg === 'object' && msg.geomStop === undefined && typeof msg.id === 'number' && msg.id !== 0
    && typeof msg.name === 'string' && msg.buffer != null;
}

/**
 * İsteğin türü (açılıştan ÖNCE, yalnız iletiye bakarak). src/main.js parse() isteğe her zaman `geom` alanını koyar:
 * ana belge açılışı (openBuffer) `geomWorkerEnabled()` değerini, XATTACH / gerçek XREF (app.parseCad) / COMPARE ise 0
 * gönderir. Disk karşılaştırma (src/ext/checkout.js) ve standart şablonu (src/ext/standards.js) işçileri alanı hiç koymaz.
 *   'main'  geom ≠ 0 → kesin ana açılış (yalnız openBuffer geometriyi işçide ister)
 *   'maybe' geom = 0 ve GEOMWORKER=0 → ana açılış ya da yan ayrıştırma olabilir (ayırt edilemez)
 *   'side'  geom alanı yok, ya da geom = 0 iken GEOMWORKER ≠ 0 → kesin yan ayrıştırma
 * Kesin karar ayrıştırmadan SONRA verilir: yükleme kancası (registerLoadHook) ana belgeye yüklenen `db` nesnesini alır,
 * vekil de işçi yanıtındaki `db`yi `onReply` ile bildirir; ikisi aynı nesneyse (===) açılış ana açılıştır.
 * @param {any} msg
 * @param {number} geomMode GEOMWORKER (src/perfworker.js geomWorkerEnabled)
 * @returns {'main'|'maybe'|'side'|null} ayrıştırma isteği değilse null
 */
export function openKind(msg, geomMode) {
  if (!isParseRequest(msg)) return null;
  if (msg.project) return 'main'; // .vcad: geometri akışı yok, açılış öncesi bellek denetimi var
  if (!Object.prototype.hasOwnProperty.call(msg, 'geom')) return 'side';
  if ((msg.geom | 0) !== 0) return 'main';
  return (geomMode | 0) === 0 ? 'maybe' : 'side';
}

/** Arabellek boyutu (ArrayBuffer, TypedArray ya da byteLength taşıyan nesne) */
export function bufferBytes(buf) {
  const n = buf && typeof buf.byteLength === 'number' ? buf.byteLength : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Ü7 fuzz: bir ayrıştırma isteğinin en uzun süresi (sn). LibreDWG (WASM) bazı bozuk DXF'lerde sonsuz döngüye giriyor; işçi
 * hiç yanıt vermediğinden "açılıyor" göstergesi sonsuza dek kalıyordu. Sınır bilerek geniştir (yavaş telefon + büyük
 * çizim): 180 sn + MB başına 20 sn.
 */
export const parseTimeoutSec = (bytes) => 180 + 20 * Math.max(0, bytes || 0) / 1048576;
const TICK_MS = 5000;

/**
 * Worker benzeri vekil. `spawn()` her çağrıda yeni bir gerçek işçi (ya da test sahtesi) döndürür.
 * @param {{
 *   spawn: () => any,
 *   beforeParse?: (msg: any) => Promise<{proceed?: boolean, reclaim?: boolean, error?: string, params?: object}>|{proceed?: boolean, reclaim?: boolean, error?: string, params?: object},
 *   shouldPreload?: () => boolean,
 *   onReclaim?: (info: {id: number, spawned: number}) => void,
 *   onDecisionError?: (err: any) => void,
 *   onReply?: (data: {id: number, ok: boolean, db?: any, error?: string}) => void,
 *   onSpawn?: () => void,
 *   onDead?: () => void,
 *   timeoutSec?: (bytes: number) => number,
 *   timeoutError?: () => string,
 *   tickMs?: number,
 * }} opts
 *   timeoutSec / timeoutError: bekçi. Sıradaki istek süresini aşarsa işçi sonlandırılır, bekleyen her istek
 *   `{id, ok: false, error}` yanıtı alır; sonraki istek yeni bir işçi kurar. Süre, duvar saatiyle değil sayılan vuruşlarla
 *   ölçülür: bilgisayar uykudan uyanınca süren açılış kesilmez.
 *   onReply: bir ayrıştırma isteğinin ilk yanıtı (`{id, ok}`; geometri parçaları değil) çağırana iletilmeden hemen önce.
 *   onSpawn / onDead: gerçek işçi kuruldu / çöktü (onerror). Çöken vekili src/main.js bırakıp yenisini kurar;
 *   izleyen taraf (BELLEKBUTCE) eski vekili listeden bu bildirimle çıkarır.
 */
export function createParserWorkerProxy(opts) {
  const spawn = opts.spawn;
  const beforeParse = opts.beforeParse || (() => ({ proceed: true, reclaim: false }));
  const shouldPreload = opts.shouldPreload || (() => true);
  let inner = null;
  let spawned = 0;      // kaç gerçek işçi kuruldu (ölçüm / test)
  let reclaimed = 0;    // kaç kez ayrıştırma sonrası sonlandırıldı
  let lastSentId = null; // işçiye en son gönderilen ayrıştırma isteğinin kimliği
  let guarding = 0;     // karar bekleyen (henüz işçiye gitmemiş) ayrıştırma isteği sayısı
  let terminated = false;
  const timeoutSec = opts.timeoutSec || parseTimeoutSec, tickMs = opts.tickMs || TICK_MS;
  const waiting = []; // işçideki yanıtlanmamış ayrıştırmalar (sırayla): {id, left (ms)}
  let ticker = null;
  const stopTicker = () => { if (ticker) { clearInterval(ticker); ticker = null; } };
  const settle = (id) => { const i = waiting.findIndex((w) => w.id === id); if (i >= 0) waiting.splice(i, 1); if (!waiting.length) stopTicker(); };
  function tick() {
    const w = waiting[0]; // işçi istekleri sırayla işler: yalnız baştaki sayılır
    if (!w) { stopTicker(); return; }
    if ((w.left -= tickMs) > 0) return;
    const dead = waiting.splice(0);
    stopTicker();
    if (inner) { try { inner.terminate(); } catch { /* yok say */ } inner = null; }
    const error = opts.timeoutError?.() || 'parse timeout';
    for (const d of dead) { const data = { id: d.id, ok: false, error }; try { opts.onReply?.(data); } catch { /* yok say */ } emit('message', { data }); }
  }
  function watch(msg, bytes) {
    waiting.push({ id: msg.id, left: timeoutSec(bytes) * 1000 });
    if (!ticker) { ticker = setInterval(tick, tickMs); ticker?.unref?.(); }
  }
  const listeners = { message: new Set(), error: new Set(), messageerror: new Set() };

  const proxy = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(msg, transfer) { post(msg, transfer); },
    terminate() { terminated = true; waiting.length = 0; stopTicker(); if (inner) { try { inner.terminate(); } catch { /* yok say */ } } inner = null; },
    addEventListener(type, fn) { listeners[type]?.add(fn); },
    removeEventListener(type, fn) { listeners[type]?.delete(fn); },
    dispatchEvent() { return true; },
    /** İç durum (BELLEKBUTCE iletişimi ve testler için) */
    get stats() { return { alive: !!inner, spawned, reclaimed, lastSentId, guarding }; },
  };

  function emit(type, ev) {
    const h = proxy['on' + type];
    if (typeof h === 'function') { try { h.call(proxy, ev); } catch (err) { setTimeout(() => { throw err; }, 0); } }
    for (const fn of listeners[type]) { try { fn.call(proxy, ev); } catch (err) { setTimeout(() => { throw err; }, 0); } }
  }

  function ensure() {
    if (inner) return inner;
    const w = spawn();
    spawned++;
    inner = w;
    try { opts.onSpawn?.(); } catch { /* yok say */ }
    w.onmessage = (ev) => {
      const d = ev?.data;
      if (d && d.idle === true) { // işçi: ayrıştırma + geometri akışı bitti, WASM belleği bırakılabilir
        if (w === inner && guarding === 0 && d.id === lastSentId) {
          try { w.terminate(); } catch { /* yok say */ }
          inner = null; reclaimed++;
          try { opts.onReclaim?.({ id: d.id, spawned }); } catch { /* yok say */ }
        }
        return; // iç ileti: çağırana iletilmez
      }
      if (w !== inner) return; // sonlandırılmış eski işçiden gecikmiş ileti
      if (d && typeof d.id === 'number' && typeof d.ok === 'boolean') settle(d.id);
      if (d && typeof d.id === 'number' && typeof d.ok === 'boolean') { try { opts.onReply?.(d); } catch { /* yok say */ } }
      emit('message', ev);
    };
    w.onerror = (ev) => {
      if (w !== inner) return;
      inner = null; waiting.length = 0; stopTicker();
      try { opts.onDead?.(); } catch { /* yok say */ }
      emit('error', ev);
    };
    w.onmessageerror = (ev) => { if (w === inner) emit('messageerror', ev); };
    return w;
  }

  function reply(data) { emit('message', { data }); }

  function post(msg, transfer) {
    if (terminated) return;
    if (msg && typeof msg === 'object' && msg.geomStop !== undefined) {
      if (inner) inner.postMessage(msg); // işçi zaten sonlandırıldıysa durdurulacak akış da yoktur
      return;
    }
    if (msg && typeof msg === 'object' && msg.id === 0 && !isParseRequest(msg)) { // önden yükleme
      if (shouldPreload()) ensure().postMessage(msg);
      return;
    }
    if (!isParseRequest(msg)) { ensure().postMessage(msg, transfer); return; }
    guarding++;
    let settled;
    try { settled = Promise.resolve(beforeParse(msg)); } catch (err) { settled = Promise.reject(err); }
    settled.then((dec) => dec || { proceed: true }, (err) => { try { opts.onDecisionError?.(err); } catch { /* yok say */ } return { proceed: true }; })
      .then((dec) => {
        guarding--;
        if (terminated) return;
        if (dec.proceed === false) { reply({ id: msg.id, ok: false, error: dec.error || 'cancelled', params: dec.params }); return; }
        const out = dec.reclaim ? { ...msg, reclaim: true } : msg;
        lastSentId = msg.id;
        const bytes = bufferBytes(msg.buffer); // aktarımdan önce (sonra 0 olur)
        ensure().postMessage(out, transfer);
        watch(msg, bytes);
      });
  }

  return proxy;
}
