// Aynı dosya iki ayrı yolla gelebilir: eşlenmiş sürücü ("Z:\proje\a.dwg") ve ağ yolu ("\\sunucu\proje\a.dwg"), subst, simgesel
// klasör. Yol metni farklı olduğundan iki sekmede açılır, biri öbürünün kaydını dış değişiklik görürdü. Burada dosyanın
// işletim sistemindeki kimliği (birim + dosya numarası) karşılaştırılır. Yalnız ADI aynı olan açık dosyalara bakılır; ucuzdur.
'use strict';
const path = require('node:path');

const later = (ms) => new Promise((r) => { const x = setTimeout(r, ms, null); x.unref?.(); });
const nameOf = (p) => path.basename(String(p)).normalize('NFC').toLowerCase();

/**
 * p, açık dosyalardan (open) biriyle aynı dosyaysa o yolu döndürür; değilse null.
 * Emin olunamazsa (numara yok, yanıt yok, birden çok sabit bağlantı) null: ayrı dosya sayılır.
 */
async function sameOpenFile(fsp, p, open, { keyOf, timeout = 1500 } = {}) {
  const k = keyOf(p), list = [...new Map([...open].map((q) => [keyOf(q), q]))];
  if (list.some(([q]) => q === k)) return null; // zaten aynı yol
  const cand = list.map(([, q]) => q).filter((q) => nameOf(q) === nameOf(p));
  if (!cand.length) return null;
  const id = async (q) => {
    const s = await Promise.race([fsp.stat(q, { bigint: true }).catch(() => null), later(timeout)]);
    return s && s.ino && s.nlink <= 1n ? s : null;
  };
  const me = await id(p);
  if (!me) return null;
  for (const q of cand) {
    const s = await id(q);
    if (s && s.dev === me.dev && s.ino === me.ino && s.size === me.size && s.mtimeNs === me.mtimeNs) return q;
  }
  return null;
}
module.exports = { sameOpenFile };
