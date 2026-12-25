// Açık çizimlerin diskteki değişikliklerini izler: etkin sekme ve arka plandaki sekmeler.
// Dosyalar 2 saniyede bir SIRAYLA ve eşzamansız denetlenir: kopuk ağ sürücüsü ana süreci dondurmaz, iş parçacığı havuzunu
// doldurmaz. Yanıt vermeyen dosyanın denetimi bitmeden yenisi başlatılmaz. Değişiklik 0,7 sn durulunca bir kez bildirilir.
'use strict';
const path = require('node:path');

const wait = (ms) => new Promise((r) => { const x = setTimeout(r, ms); x.unref?.(); });
const GONE = new Set(['ENOENT', 'ENOTDIR']);

/** @param {{fsp, statOf, sameStat, keyOf, emit, interval?, settle?, timeout?}} o */
function createWatcher({ fsp, statOf, sameStat, keyOf, emit, interval = 2000, settle = 700, timeout = 5000 }) {
  const files = new Map(); // anahtar → izlenen dosya
  let current = null, back = new Set(), timer = null, polling = false;

  /** Diskteki durum: {mtimeMs, size…} | null (silinmiş) | undefined (ulaşılamıyor) */
  async function look(p) {
    try { return statOf(await fsp.stat(p)); } catch (e) {
      if (!GONE.has(e?.code)) return undefined;
      try { return (await fsp.stat(path.dirname(p))).isDirectory() ? null : undefined; } catch { return undefined; } // klasör de yok: ağ kopmuş / taşınmış
    }
  }
  /** Süreli bakış; süren bakış varsa yenisi açılmaz (undefined) */
  async function peek(w) {
    if (w.busy) return undefined;
    w.busy = look(w.path).finally(() => { w.busy = null; });
    return Promise.race([w.busy, wait(timeout)]);
  }
  function add(p) {
    const k = keyOf(p);
    let w = files.get(k);
    if (!w) { w = { path: p, known: undefined, pending: null, notified: undefined, timer: null, lost: 0, busy: null, ready: null, gen: 0 }; files.set(k, w); w.ready = accept(w); }
    if (!timer) { timer = setInterval(poll, interval); timer.unref?.(); }
    return w;
  }
  function drop(k) {
    const w = files.get(k);
    if (!w) return;
    clearTimeout(w.timer); files.delete(k);
    if (!files.size && timer) { clearInterval(timer); timer = null; }
  }
  const prune = () => { for (const k of [...files.keys()]) if (k !== current && !back.has(k)) drop(k); };
  /** Diskteki durumu "bilinen" say */
  async function accept(w) {
    clearTimeout(w.timer); w.pending = null; w.notified = undefined;
    const gen = ++w.gen, st = await Promise.race([look(w.path), wait(timeout)]);
    if (st !== undefined && gen === w.gen) w.known = st; // bu arada kendimiz yazdıysak eski ölçü geçersiz
    return w.known;
  }
  async function check(w) {
    await w.ready;
    const cur = await peek(w);
    if (files.get(keyOf(w.path)) !== w) return;
    if (cur === undefined) { if (++w.lost === 2) emit({ kind: 'unreachable', path: w.path }); return; }
    w.lost = 0;
    if (w.known === undefined) { w.known = cur; return; } // açılışta ulaşılamamıştı
    if (sameStat(cur, w.known)) { w.pending = null; w.notified = undefined; return; }
    if (w.notified !== undefined && sameStat(cur, w.notified)) return; // bu durum zaten bildirildi
    if (!w.pending || !sameStat(cur, w.pending.stat)) { // yazma sürüyor olabilir: durulmasını bekle
      w.pending = { stat: cur }; clearTimeout(w.timer);
      w.timer = setTimeout(() => check(w), settle); w.timer.unref?.();
      return;
    }
    w.pending = null; w.notified = cur;
    emit({ kind: cur ? 'changed' : 'deleted', path: w.path, stat: cur, known: w.known });
  }
  async function poll() {
    if (polling) return;
    polling = true;
    try { for (const w of [...files.values()]) await check(w); } finally { polling = false; }
  }

  return {
    /** Etkin çizim (null: yok). Aynı yolla yeniden çağırmak diskteki durumu bilinen yapar. → bilinen durum */
    async setCurrent(p) {
      if (p == null) { current = null; prune(); return null; }
      const k = keyOf(p), had = files.has(k);
      current = k;
      const w = add(p);
      prune();
      if (had) w.ready = accept(w);
      await w.ready;
      return w.known ?? null;
    },
    /** Arka plandaki sekmelerin dosyaları (tam liste) */
    setBackground(list) { back = new Set(list.map(keyOf)); for (const p of list) add(p); prune(); },
    /** Kendi kaydımız dış değişiklik sayılmaz (yazımın hemen ardından, eşzamanlı ölçülen durumla) */
    wrote(p, st) { const w = files.get(keyOf(p)); if (!w) return; clearTimeout(w.timer); w.gen++; w.known = st; w.pending = null; w.notified = undefined; },
    async info() {
      const w = current && files.get(current);
      if (!w) return null;
      await w.ready;
      const known = w.known ?? null;
      await check(w);
      return { path: w.path, known, disk: (await peek(w)) ?? null };
    },
    isCurrent: (p) => current != null && current === keyOf(p),
    poll, size: () => files.size, paths: () => [...files.values()].map((w) => w.path),
    stop() { current = null; back = new Set(); prune(); },
  };
}
module.exports = { createWatcher };
