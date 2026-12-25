// Birden çok dosya bırakma: yerleştirme isteyen dosyalar (resim, PDF altlığı) tek tek işlenir. Sonraki dosyanın penceresi, öncekinin
// yerleştirme aracı bitince (ya da Esc) açılır; yoksa her yeni araç öncekini iptal eder ve yalnız son dosya kalır. Saf modül (DOM yok).

/**
 * @param {{handle: (item) => Promise, idle: () => Promise, target: () => any, stopped?: (left: number) => void, waiting?: (n: number) => void}} o
 *   handle: bir dosyayı işler (hatayı kendi bildirir); idle: çizimde etkin araç kalmayınca çözülür; target: etkin çizim;
 *   stopped: beklerken başka çizime geçildi, kalan dosyalar bırakıldı; waiting: önceki bırakma sürerken gelen dosyalar sıraya girdi
 * @returns {(items: Array) => Promise} dosyaları sıraya ekler; kendi dosyaları bitince çözülür
 */
export function createDropQueue({ handle, idle, target, stopped = () => {}, waiting = () => {} }) {
  let tail = null;
  const work = async (items) => {
    for (let i = 0; i < items.length; i++) {
      try { await handle(items[i]); } catch (err) { console.error(err); }
      if (i === items.length - 1) break;
      const doc = target();
      await idle();
      if (target() !== doc) { stopped(items.length - i - 1); return; }
    }
  };
  return (items) => {
    if (tail) waiting(items.length);
    const p = tail ? tail.then(idle).then(() => work(items)) : work(items);
    tail = p;
    return p.finally(() => { if (tail === p) tail = null; });
  };
}
