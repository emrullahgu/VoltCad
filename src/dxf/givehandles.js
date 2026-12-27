// Tutamaçsız varlık kaydı (dosya uyumu, R2000+ DXF). LibreDWG böyle nesneye kendi tutamacını veriyor, kaynak metindeki kayıt ise tutamaçsız
// kalıyordu: kaynak yaması (patchwriter.js) kaydı "VoltCAD'in yüklemediği nesne" sayıp aynen yazıyor, nesneyi de yeni diye ekliyordu (her
// kayıtta ikizleme; silinen nesnenin geri gelmesi). Tutamaç okumadan önce kaynağa yazılır: metin, geçiş verisi ve LibreDWG aynı değeri
// görür. Aynı tutamacı taşıyan ikinci varlık da yeni tutamaç alır. Öteki bayt değişmez. Saf modül, işçide çalışır.
import { normH, isPointerCode } from './sourcedoc.js';

const LIMIT = 2 ** 48;

/** Varlık kayıtlarında tutamaç eksiği arar (src/dxfpass.js scanDxfPass) */
export class HandleCheck {
  constructor() { this.seen = new Set(); this.bad = 0; }
  entity(h) { if (!h || this.seen.has(h)) this.bad++; else this.seen.add(h); }
}

/** DXF baytları → varlık kayıtlarına (ENTITIES, BLOCKS; alt kayıtlar dahil) eksik tutamaçları yazılmış kopya */
export function giveHandles(u8) {
  const n = u8.length, dec = (a, b) => { let s = ''; while (a < b && u8[a] <= 32) a++; while (b > a && u8[b - 1] <= 32) b--; for (; a < b; a++) s += String.fromCharCode(u8[a]); return s; };
  const at = []; // {pos: ekleme yeri, from/to: değiştirilecek değer satırı, crlf}
  const seen = new Set();
  let pos = 0, sec = '', named = false, rec = null, top = 0, grp = false, seedAt = false;
  const eol = (p) => { let e = u8.indexOf(10, p); if (e < 0) e = n; return e; };
  const note = (h) => { const v = parseInt(h, 16); if (v > top && v < LIMIT) top = v; };
  const flush = () => {
    if (rec && (!rec.h || seen.has(rec.h))) at.push(rec);
    if (rec?.h) seen.add(rec.h);
    rec = null;
  };
  while (pos < n) {
    const c0 = pos, c1 = eol(pos); if (c1 >= n) break;
    const v0 = c1 + 1, v1 = eol(v0);
    pos = v1 + 1;
    const code = parseInt(dec(c0, c1), 10);
    if (!Number.isFinite(code)) break;
    if (code === 0) {
      flush(); grp = false; seedAt = false;
      const t = dec(v0, v1).toUpperCase();
      named = t === 'SECTION';
      if (t === 'ENDSEC') sec = '';
      else if (!named && (sec === 'ENTITIES' || sec === 'BLOCKS') && t !== 'BLOCK' && t !== 'ENDBLK' && t !== 'EOF') rec = { pos: Math.min(pos, n), from: -1, to: -1, h: null, crlf: u8[v1 - 1] === 13 };
      continue;
    }
    if (code === 2 && named) { sec = dec(v0, v1).toUpperCase(); named = false; continue; }
    if (sec === 'HEADER') { if (code === 9) seedAt = dec(v0, v1) === '$HANDSEED'; else if (seedAt && code === 5) { const h = normH(dec(v0, v1)); if (h) { const v = parseInt(h, 16) - 1; if (v > top && v < LIMIT) top = v; } } continue; }
    if (code === 102) { grp = u8.subarray(v0, v1).includes(123); continue; }
    if (code === 5 || code === 105) {
      const h = normH(dec(v0, v1));
      if (h) note(h);
      if (rec && code === 5 && !grp && rec.from < 0) { rec.h = h; rec.from = v0; rec.to = v1; }
    } else if (isPointerCode(code)) { const h = normH(dec(v0, v1)); if (h) note(h); }
  }
  flush();
  if (!at.length) return u8;
  const te = new TextEncoder(), ins = at.map((r) => {
    const h = (++top).toString(16).toUpperCase(), nl = r.crlf ? '\r\n' : '\n';
    return r.from < 0 ? [r.pos, r.pos, te.encode('  5' + nl + h + nl)] : [r.from, r.to, te.encode(h + (r.crlf ? '\r' : ''))];
  });
  const out = new Uint8Array(n + ins.reduce((s, [a, b, t]) => s + t.length - (b - a), 0));
  let o = 0, from = 0;
  for (const [a, b, t] of ins) { out.set(u8.subarray(from, a), o); o += a - from; out.set(t, o); o += t.length; from = b; }
  out.set(u8.subarray(from), o);
  return out;
}
