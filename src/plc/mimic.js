// SCADA mimik SVG'si — PLC etiketleriyle etiketlenmiş sade tek hat / proses akışı — saf mantık, DOM yok.
// Arayüz: src/ext/plcpages.js (PLCMIMIK / PLCMIMIC) · Model: src/plc.js · Belge: docs/features/plcpages.md
//
// Çıktı düz SVG 1.1'dir (betik, dış başvuru, yazı tipi dosyası yok): her etiket bir <text class="tag …" data-tag="SEMBOL"
// data-addr="%I0.0" data-type="BOOL" data-io="DI"> öğesidir; SCADA / HMI aracında etiket bağlama bu özniteliklerle yapılır
// (belirli bir ürünün mimik biçimi değildir). Durum göstergesi (data-ind) her etiketin yanında küçük bir kutudur.
//
// Düzen:
//   - Akış verilmezse (varsayılan): her PLC istasyonu yatay bir "proses / bara hattı"dır; hattın altına o istasyondaki
//     cihazlar (DT'ye göre gruplanmış etiketler) eşit aralıkla asılır. Cihazsız etiketler istasyonun "Diğer" grubundadır.
//   - Akış verilirse: düğümler {id, label, kind?, parent?, devices?: [DT…], tags?: [sembol…]} ağaç olarak (kök üstte, çocuklar
//     alt sırada, yaprak sayısına göre genişlik) çizilir; etiketler düğüme devices (cihaz DT'si) ya da tags (sembol) ile
//     bağlanır. Hiçbir düğüme bağlanmayan etiketler "Bağlanmamış etiketler" kutusunda listelenir — her etiket SVG'de tam bir
//     kez geçer.
// Cihaz türü sembolü IEC 81346-2 sınıf harfi önekinden sezgiyle seçilir (M motor, Q/K anahtarlama, B ölçüm, P/H gösterge,
// T dönüştürücü, Y/QM vana; proje kabulüdür) — sembol grafiği VoltCAD'in kendi sade çizimidir.
import { assignmentRows, allocate, usedRow, stationByUid } from '../plc.js';
import { t, tOut } from '../i18n.js';

export const SYM = Object.freeze({ motor: t('Motor'), valve: t('Vana'), sensor: t('Ölçüm / verici'), switch: t('Anahtarlama'), lamp: t('Gösterge'), drive: t('Sürücü'), panel: t('Pano'), generic: t('Genel') });
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '');
const f = (v) => String(Math.round(v * 100) / 100);

/** Cihaz DT'sinden tür (son ürün düzeyinin harf öneki) */
export function deviceKind(dt) {
  const prod = (String(dt || '').match(/-([A-Za-z]+)[^-]*$/) || [])[1]?.toUpperCase() || '';
  if (!prod) return 'generic';
  if (prod.startsWith('QM') || prod.startsWith('Y')) return 'valve';
  if (prod.startsWith('M')) return 'motor';
  if (prod.startsWith('T')) return 'drive';
  if (prod.startsWith('B')) return 'sensor';
  if (prod.startsWith('P') || prod.startsWith('H')) return 'lamp';
  if (prod.startsWith('Q') || prod.startsWith('K')) return 'switch';
  if (prod.startsWith('W') || prod.startsWith('X') || prod.startsWith('A')) return 'panel';
  return 'generic';
}

/** Sembol çizimi (merkez cx, cy; yarıçap r) */
function symbol(kind, cx, cy, r) {
  const c = `class="sym ${kind}"`;
  switch (kind) {
    case 'motor': return `<circle ${c} cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}"/><text class="symtxt" x="${f(cx)}" y="${f(cy + 4)}">M</text>`;
    case 'valve': return `<path ${c} d="M${f(cx - r)} ${f(cy - r * 0.6)} L${f(cx + r)} ${f(cy + r * 0.6)} L${f(cx + r)} ${f(cy - r * 0.6)} L${f(cx - r)} ${f(cy + r * 0.6)} Z"/>`;
    case 'sensor': return `<circle ${c} cx="${f(cx)}" cy="${f(cy)}" r="${f(r * 0.8)}"/><line class="sym" x1="${f(cx - r * 0.8)}" y1="${f(cy)}" x2="${f(cx + r * 0.8)}" y2="${f(cy)}"/>`;
    case 'lamp': return `<circle ${c} cx="${f(cx)}" cy="${f(cy)}" r="${f(r * 0.7)}"/><path class="sym" d="M${f(cx - r * 0.5)} ${f(cy - r * 0.5)} L${f(cx + r * 0.5)} ${f(cy + r * 0.5)} M${f(cx - r * 0.5)} ${f(cy + r * 0.5)} L${f(cx + r * 0.5)} ${f(cy - r * 0.5)}"/>`;
    case 'drive': return `<rect ${c} x="${f(cx - r)}" y="${f(cy - r)}" width="${f(2 * r)}" height="${f(2 * r)}"/><line class="sym" x1="${f(cx - r)}" y1="${f(cy + r)}" x2="${f(cx + r)}" y2="${f(cy - r)}"/>`;
    case 'switch': return `<rect ${c} x="${f(cx - r * 0.8)}" y="${f(cy - r * 0.8)}" width="${f(1.6 * r)}" height="${f(1.6 * r)}"/><line class="sym" x1="${f(cx - r * 0.4)}" y1="${f(cy + r * 0.4)}" x2="${f(cx + r * 0.4)}" y2="${f(cy - r * 0.5)}"/>`;
    case 'panel': return `<rect ${c} x="${f(cx - r)}" y="${f(cy - r * 0.6)}" width="${f(2 * r)}" height="${f(1.2 * r)}"/>`;
    default: return `<rect ${c} x="${f(cx - r)}" y="${f(cy - r * 0.7)}" width="${f(2 * r)}" height="${f(1.4 * r)}" rx="3"/>`;
  }
}

/** Kullanılan, sembollü atama satırları → etiket kayıtları */
export function mimicTags(m, o = {}) {
  const rows = o.rows || assignmentRows(m, { alloc: o.alloc || allocate(m), devices: o.devices || null });
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    if (r.out || !r.symbol || !usedRow(r)) continue;
    const k = r.symbol.toUpperCase();
    if (seen.has(k)) continue; // çift sembol (PLC.DUPSYM) bir kez çizilir
    seen.add(k);
    out.push({ symbol: r.symbol, address: r.address, dataType: r.dataType, kind: r.kind, device: r.device, comment: r.comment, station: r.station?.uid || r.card.station });
  }
  return out;
}

const idOf = (s, used) => {
  let id = String(s).replace(/[^A-Za-z0-9_-]/g, '_');
  if (!/^[A-Za-z_]/.test(id)) id = `_${id}`;
  let x = id, i = 2;
  while (used.has(x)) x = `${id}_${i++}`;
  used.add(x);
  return x;
};

/**
 * Mimik SVG'si.
 * @param {object} m  PLC modeli
 * @param {{flow?: object[], title?: string, rows?, devices?, maxTags?: number}} o
 * @returns {{svg: string, tags: number, groups: number, unbound: number, width: number, height: number}}
 */
export function mimicSvg(m, o = {}) {
  const tags = mimicTags(m, o);
  const ids = new Set();
  const groups = []; // {label, kind, tags[], x, y, children?}
  const GW = 150, TAGH = 13, SYMR = 14, TOP = 60;
  const parts = [];
  let W = 400, Hh = 200, unbound = 0;
  const groupBox = (g, x, y) => {
    // sembol, cihaz etiketi ve etiket listesi; dönüş: alt kenar
    const cx = x + GW / 2;
    const out = [`<g class="dev" id="${idOf(`dev-${g.label || 'grup'}`, ids)}" data-device="${esc(g.device || '')}" data-kind="${g.kind}">`];
    out.push(`<line class="drop" x1="${f(cx)}" y1="${f(y - 18)}" x2="${f(cx)}" y2="${f(y)}"/>`);
    out.push(symbol(g.kind, cx, y + SYMR, SYMR));
    out.push(`<text class="dev-label" x="${f(cx)}" y="${f(y + 2 * SYMR + 13)}">${esc(g.label)}</text>`);
    let ty = y + 2 * SYMR + 28;
    for (const t of g.tags) {
      out.push(`<rect class="ind ${t.kind.toLowerCase()}" data-ind="${esc(t.symbol)}" x="${f(x + 6)}" y="${f(ty - 8)}" width="8" height="8"/>`);
      out.push(`<text class="tag ${t.kind.toLowerCase()}" id="${idOf(`tag-${t.symbol}`, ids)}" data-tag="${esc(t.symbol)}" data-addr="${esc(t.address)}" data-type="${esc(t.dataType)}" data-io="${esc(t.kind)}" x="${f(x + 18)}" y="${f(ty)}"><title>${esc([t.address, t.comment].filter(Boolean).join(' — '))}</title>${esc(t.symbol)}</text>`);
      ty += TAGH;
    }
    out.push('</g>');
    parts.push(out.join(''));
    return ty;
  };
  const byDevice = (list) => {
    const map = new Map();
    for (const t of list) { const k = t.device || ''; if (!map.has(k)) map.set(k, []); map.get(k).push(t); }
    return [...map].sort(([a], [b]) => (a === '') - (b === '') || a.localeCompare(b, 'tr')).map(([dev, ts]) => ({ label: dev || tOut('Diğer'), device: dev, kind: dev ? deviceKind(dev) : 'generic', tags: ts }));
  };
  if (!Array.isArray(o.flow) || !o.flow.length) {
    // istasyon başına yatay hat
    let y = TOP, maxX = 400;
    const stations = m.stations.length ? m.stations : [{ uid: '', name: 'PLC' }];
    for (const s of stations) {
      const list = tags.filter((t) => t.station === s.uid || (!s.uid));
      if (!list.length) continue;
      const gs = byDevice(list);
      const lineY = y + 22;
      const x1 = 40 + gs.length * (GW + 10);
      parts.push(`<g class="station" id="${idOf(`st-${s.name}`, ids)}"><text class="st-label" x="30" y="${f(y + 12)}">${esc(`${s.name}${s.dt ? `  ${s.dt}` : ''}`)}</text><line class="bus" x1="30" y1="${f(lineY)}" x2="${f(x1)}" y2="${f(lineY)}"/></g>`);
      let bottom = lineY;
      gs.forEach((g, i) => { bottom = Math.max(bottom, groupBox(g, 40 + i * (GW + 10), lineY + 18)); groups.push(g); });
      maxX = Math.max(maxX, x1 + 30);
      y = bottom + 30;
    }
    W = maxX; Hh = Math.max(200, y);
  } else {
    // ağaç düzeni
    const nodes = new Map();
    for (const n of o.flow.slice(0, 2000)) if (n && n.id != null && !nodes.has(String(n.id))) nodes.set(String(n.id), { ...n, id: String(n.id), kids: [], tags: [] });
    for (const n of nodes.values()) if (n.parent != null && nodes.has(String(n.parent)) && String(n.parent) !== n.id) nodes.get(String(n.parent)).kids.push(n);
    // döngü koruması: kökten erişilemeyenler kök sayılır
    const reach = new Set();
    const roots = [...nodes.values()].filter((n) => n.parent == null || !nodes.has(String(n.parent)) || String(n.parent) === n.id);
    const walk = (n, d) => { if (reach.has(n.id) || d > 64) return; reach.add(n.id); n.kids.forEach((k) => walk(k, d + 1)); };
    roots.forEach((r) => walk(r, 0));
    for (const n of nodes.values()) if (!reach.has(n.id)) { roots.push(n); walk(n, 0); }
    // etiket bağlama
    const devOf = new Map(), symOf = new Map();
    for (const n of nodes.values()) {
      for (const d of Array.isArray(n.devices) ? n.devices : []) if (!devOf.has(String(d))) devOf.set(String(d), n);
      for (const s of Array.isArray(n.tags) ? n.tags : []) if (!symOf.has(String(s).toUpperCase())) symOf.set(String(s).toUpperCase(), n);
    }
    const rest = [];
    for (const t of tags) { const n = symOf.get(t.symbol.toUpperCase()) || (t.device && devOf.get(t.device)); if (n) n.tags.push(t); else rest.push(t); }
    // yaprak sayısı → genişlik
    const leaves = (n, seen = new Set()) => { if (seen.has(n.id)) return 1; seen.add(n.id); return n.kids.length ? n.kids.reduce((s, k) => s + leaves(k, seen), 0) : 1; };
    const depthH = new Map();
    const heightOf = (n) => 2 * SYMR + 40 + n.tags.length * TAGH;
    const levelH = (n, d, seen = new Set()) => { if (seen.has(n.id)) return; seen.add(n.id); depthH.set(d, Math.max(depthH.get(d) || 0, heightOf(n))); n.kids.forEach((k) => levelH(k, d + 1, seen)); };
    roots.forEach((r) => levelH(r, 0));
    const levelY = [TOP];
    for (let d = 1; d <= depthH.size; d++) levelY[d] = levelY[d - 1] + (depthH.get(d - 1) || 0) + 40;
    let x0 = 30;
    const placed = new Set();
    const place = (n, d, x) => {
      if (placed.has(n.id)) return;
      placed.add(n.id);
      const w = leaves(n) * (GW + 10);
      const nx = x + w / 2 - GW / 2, ny = levelY[d] + 18;
      if (n.kids.length) {
        const cy = levelY[d + 1] - 4;
        const kx = []; let kxPos = x;
        for (const k of n.kids) { const kw = leaves(k) * (GW + 10); kx.push(kxPos + kw / 2); kxPos += kw; }
        parts.push(`<path class="bus" d="M${f(nx + GW / 2)} ${f(ny + 2 * SYMR)} L${f(nx + GW / 2)} ${f(cy)} M${f(kx[0])} ${f(cy)} L${f(kx[kx.length - 1])} ${f(cy)}"/>`);
      }
      groupBox({ label: String(n.label ?? n.id).slice(0, 60), device: (n.devices || [])[0] || '', kind: SYM[n.kind] ? n.kind : (n.devices?.[0] ? deviceKind(n.devices[0]) : 'generic'), tags: n.tags }, nx, ny);
      groups.push(n);
      let kxPos = x;
      for (const k of n.kids) { place(k, d + 1, kxPos); kxPos += leaves(k) * (GW + 10); }
    };
    for (const r of roots) { place(r, 0, x0); x0 += leaves(r) * (GW + 10) + 20; }
    let maxY = levelY[levelY.length - 1] + (depthH.get(depthH.size - 1) || 0) + 40;
    if (rest.length) {
      unbound = rest.length;
      parts.push(`<text class="st-label" x="30" y="${f(maxY)}">${esc(tOut('Bağlanmamış etiketler'))}</text>`);
      const gs = byDevice(rest);
      let bottom = maxY;
      gs.forEach((g, i) => { bottom = Math.max(bottom, groupBox(g, 40 + i * (GW + 10), maxY + 36)); groups.push(g); });
      x0 = Math.max(x0, 40 + gs.length * (GW + 10));
      maxY = bottom + 20;
    }
    W = Math.max(400, x0 + 20); Hh = Math.max(200, maxY);
  }
  const title = o.title || tOut('PLC mimik');
  const css = [
    "svg{background:#fff;font-family:Arial,'Liberation Sans',Helvetica,'DejaVu Sans',sans-serif}", '.bus{stroke:#1f4e79;stroke-width:4;fill:none}', '.drop{stroke:#1f4e79;stroke-width:2}',
    '.sym{fill:#eef3f8;stroke:#1f4e79;stroke-width:2}', '.symtxt{font-size:13px;font-weight:bold;text-anchor:middle;fill:#1f4e79}',
    '.dev-label{font-size:11px;font-weight:bold;text-anchor:middle}', '.st-label{font-size:14px;font-weight:bold}', ".tag{font-size:10px;font-family:Consolas,Menlo,'DejaVu Sans Mono','Liberation Mono',monospace}",
    '.ind{fill:#bbb;stroke:#555;stroke-width:.5}', '.ind.do,.ind.ao{fill:#9cc3e6}', '.ind.ai{fill:#c6e0b4}', '.title{font-size:16px;font-weight:bold}',
  ].join('');
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${f(W)}" height="${f(Hh)}" viewBox="0 0 ${f(W)} ${f(Hh)}">`
    + `<title>${esc(title)}</title><desc>${esc(tOut('VoltCAD PLC mimik — {n} etiket; etiket bağlama data-tag / data-addr öznitelikleriyle', { n: tags.length }))}</desc>`
    + `<style>${css}</style><text class="title" x="30" y="30">${esc(title)}</text>${parts.join('')}</svg>\n`;
  return { svg, tags: tags.length, groups: groups.length, unbound, width: W, height: Hh };
}

/** Basit iyi biçimlilik denetimi (öğe yığını; testler ve dışa aktarma öncesi) — hata yoksa null */
export function svgWellFormed(svg) {
  const s = String(svg).replace(/^<\?xml[^?]*\?>\s*/, '');
  const stack = [];
  const re = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>|<!--[\s\S]*?-->|([<>])/g;
  let mm, roots = 0;
  while ((mm = re.exec(s))) {
    if (mm[5]) return t('Kaçışsız "{mm}" (konum {index})', { mm: mm[5], index: mm.index });
    if (mm[0].startsWith('<!--')) continue;
    const [, close, name, , self] = mm;
    if (close) { const top = stack.pop(); if (top !== name) return t('</{name}> beklenmedik (açık: {top})', { name, top: top || t('yok') }); }
    else if (!self) { if (!stack.length) roots++; stack.push(name); }
    else if (!stack.length) roots++;
  }
  if (stack.length) return t('Kapanmamış öğe: {stack}', { stack: stack.join(' > ') });
  if (roots !== 1) return t('Kök öğe sayısı {roots}', { roots });
  return null;
}

export const _internal = { esc, stationByUid };
