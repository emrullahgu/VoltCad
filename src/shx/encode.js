// SHX derleyicisi (ayrıştırıcının tersi) — saf mantık. Testler kendi SHX baytlarını bununla üretir (üçüncü taraf SHX
// dosyası indirilmez / depoya konmaz). Biçim ayrıntısı: src/shx/parse.js başlığı.
//
// encodeShx({kind: 'shapes'|'unifont'|'bigfont', name, above, below, modes, width, encoding, ranges, shapes: [{code, name, spec}]})
//   spec: belirtim baytları dizisi (0 ile bitmesi gerekmez; eklenir). Negatif değerler işaretli bayt (ikiye tümleyen) yazılır.
//   Dönüş: Uint8Array

const enc = (s) => Array.from(String(s || ''), (c) => c.charCodeAt(0) & 0xff);
const byte = (v) => (v < 0 ? (256 + v) & 0xff : v & 0xff);

function defBytes(name, spec) {
  const body = (spec || []).map(byte);
  if (body[body.length - 1] !== 0) body.push(0);
  return [...enc(name), 0, ...body];
}

export function encodeShx(def) {
  const kind = def.kind || 'shapes';
  const out = [];
  const u16 = (v) => out.push(v & 0xff, (v >> 8) & 0xff);
  const u32 = (v) => out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  const sig = kind === 'shapes' ? `AutoCAD-86 shapes ${def.version || '1.0'}` : `AutoCAD-86 ${kind} 1.0`;
  out.push(...enc(sig), 13, 10, 0x1a);
  const shapes = (def.shapes || []).slice().sort((a, b) => a.code - b.code);
  if (kind === 'shapes') {
    const all = [];
    if (def.above != null) all.push({ code: 0, bytes: defBytes(def.name || '', [def.above, def.below || 0, def.modes || 0, 0]) });
    for (const s of shapes) all.push({ code: s.code, bytes: defBytes(s.name || '', s.spec) });
    u16(all.length ? all[0].code : 0); u16(all.length ? all[all.length - 1].code : 0); u16(all.length);
    for (const s of all) { u16(s.code); u16(s.bytes.length); }
    for (const s of all) out.push(...s.bytes);
  } else if (kind === 'unifont') {
    const info = defBytes(def.name || '', [def.above || 0, def.below || 0, def.modes || 0, def.encoding || 0, def.type || 0, 0]);
    u32(shapes.length + 1); u16(info.length); out.push(...info);
    for (const s of shapes) { const b = defBytes(s.name || '', s.spec); u16(s.code); u16(b.length); out.push(...b); }
  } else {
    const ranges = def.ranges || [];
    const all = [{ code: 0, bytes: defBytes(def.name || '', [def.above || 0, 0, def.modes || 0, def.width || 0, 0]) }, ...shapes.map((s) => ({ code: s.code, bytes: defBytes(s.name || '', s.spec) }))];
    const empty = def.emptySlots | 0; // boş dizin girdileri (gerçek dosyalarda karma tablo boşlukları)
    u16(8); u16(all.length + empty); u16(ranges.length);
    for (const [a, b] of ranges) { u16(a); u16(b); }
    let off = out.length + (all.length + empty) * 8;
    for (const s of all) { u16(s.code); u16(s.bytes.length); u32(off); off += s.bytes.length; }
    for (let i = 0; i < empty; i++) { u16(0); u16(0); u32(0); }
    for (const s of all) out.push(...s.bytes);
  }
  return Uint8Array.from(out);
}

/**
 * Çizgi listesini (yazı tipi birimlerinde tamsayı noktalar) şekil belirtimine çevirir: kalem kaldır + 8 (dx,dy) +
 * kalem indir + 9 (dx,dy)… (0,0). Büyük adımlar −127…127 aralığına bölünür. adv: kalemin bitiş noktası (ilerleme).
 */
export function pathsToSpec(paths, adv = [0, 0]) {
  const spec = [];
  let x = 0, y = 0;
  const steps = (dx, dy) => {
    const out = [];
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 127));
    let px = 0, py = 0;
    for (let k = 1; k <= n; k++) { const nx = Math.round((dx * k) / n), ny = Math.round((dy * k) / n); out.push([nx - px, ny - py]); px = nx; py = ny; }
    return out;
  };
  for (const p of paths) {
    if (p.length < 4) continue;
    const sx = Math.round(p[0]), sy = Math.round(p[1]);
    spec.push(2);
    for (const [dx, dy] of steps(sx - x, sy - y)) spec.push(8, dx, dy);
    x = sx; y = sy;
    spec.push(1, 9);
    for (let i = 2; i < p.length; i += 2) {
      const nx = Math.round(p[i]), ny = Math.round(p[i + 1]);
      for (const [dx, dy] of steps(nx - x, ny - y)) if (dx || dy) spec.push(dx, dy);
      x = nx; y = ny;
    }
    spec.push(0, 0);
  }
  spec.push(2);
  for (const [dx, dy] of steps(Math.round(adv[0]) - x, Math.round(adv[1]) - y)) if (dx || dy) spec.push(8, dx, dy);
  spec.push(0);
  return spec;
}
