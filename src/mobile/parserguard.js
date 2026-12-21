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

/** Ana belge açılışı mı? src/main.js parse() isteğe her zaman `geom` alanını koyar; yan işçiler (karşılaştırma, standart) koymaz. */
export function isMainOpen(msg) {
  return isParseRequest(msg) && Object.prototype.hasOwnProperty.call(msg, 'geom');
}

/** Arabellek boyutu (ArrayBuffer, TypedArray ya da byteLength taşıyan nesne) */
export function bufferBytes(buf) {
  const n = buf && typeof buf.byteLength === 'number' ? buf.byteLength : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Worker benzeri vekil. `spawn()` her çağrıda yeni bir gerçek işçi (ya da test sahtesi) döndürür.
 * @param {{
 *   spawn: () => any,
 *   beforeParse?: (msg: any) => Promise<{proceed?: boolean, reclaim?: boolean, error?: string, params?: object}>|{proceed?: boolean, reclaim?: boolean, error?: string, params?: object},
 *   shouldPreload?: () => boolean,
 *   onReclaim?: (info: {id: number, spawned: number}) => void,
 *   onDecisionError?: (err: any) => void,
 * }} opts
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
  const listeners = { message: new Set(), error: new Set(), messageerror: new Set() };

  const proxy = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(msg, transfer) { post(msg, transfer); },
    terminate() { terminated = true; if (inner) { try { inner.terminate(); } catch { /* yok say */ } } inner = null; },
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
      emit('message', ev);
    };
    w.onerror = (ev) => { if (w === inner) { inner = null; emit('error', ev); } };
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
        ensure().postMessage(out, transfer);
      });
  }

  return proxy;
}
