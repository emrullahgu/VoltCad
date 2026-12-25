// Düzgün kapanış: yeni bağlantı alınmaz, süren istekler biter, bellekteki değişiklikler diske yazılır. SIGINT (Ctrl+C), SIGTERM ve
// (Windows'ta SIGTERM iletilmediği için) ana sürecin gönderdiği 'shutdown' iletisi dinlenir.
/**
 * Süreci bitir. process.exit() fetch'in hemen ardından çağrılırsa Windows'ta libuv doğrulaması süreci düşürüyor (0xC0000409):
 * önce olay döngüsünün kendiliğinden boşalması beklenir, açık kalan bir tutamaç varsa waitMs sonra zorla çıkılır.
 */
export function exitProcess(code = 0, { proc = process, waitMs = 2000 } = {}) {
  proc.exitCode = code;
  if (proc.connected) proc.disconnect();
  setTimeout(() => proc.exit(code), waitMs).unref();
}

/** steps: sırayla çalışan kapanış işleri (biri hata verse de diğerleri çalışır). Dönüş: kapatma işlevi */
export function installShutdown({ server, steps = [], graceMs = 8000, log = console.error, proc = process, exit = (c) => exitProcess(c) }) {
  let closing = null;
  const shutdown = (why = '') => (closing ||= (async () => {
    log(`[kapanış] ${why}`);
    await new Promise((done) => {
      const t = setTimeout(() => { server.closeAllConnections?.(); }, graceMs);
      server.close(() => { clearTimeout(t); done(); });
      server.closeIdleConnections?.();
    });
    let code = 0;
    for (const f of steps) { try { await f(); } catch (err) { code = 1; log('[kapanış]', err?.code || err?.message || err); } }
    exit(code);
  })());
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) proc.on(s, () => shutdown(s));
  proc.on('message', (m) => { if (m === 'shutdown') shutdown('shutdown'); });
  return shutdown;
}
