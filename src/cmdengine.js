// Komut motoru: AutoLISP (command ...) çağrıları ve .scr betikleri için AutoCAD komut satırı sözdizimi
import { Ename, PickSet, PAUSE, LispError, toNum, toPoint } from './lisp.js';
import { translate, rotate, mul, scale } from './geometry.js';
import { transformEntity } from './document.js';
import { ensureSymbolBlock, SYMBOLS } from './symbols.js';
import { explodeEntity } from './modify.js';
import { ACI } from './colors.js';
import { runUndoTokens } from './undomem.js';
import { parseModeList } from './snaps.js';
import { registry as EXT } from './ext-api.js';

const D2R = Math.PI / 180;
const COLOR_NAMES = { RED: 1, KIRMIZI: 1, YELLOW: 2, SARI: 2, GREEN: 3, YESIL: 3, 'YEŞİL': 3, CYAN: 4, BLUE: 5, MAVI: 5, 'MAVİ': 5, MAGENTA: 6, WHITE: 7, BEYAZ: 7, BYLAYER: 256, BYBLOCK: 0 };
const JUST = { L: [0, 0], C: [1, 0], R: [2, 0], A: [3, 0], M: [4, 0], F: [5, 0], TL: [0, 3], TC: [1, 3], TR: [2, 3], ML: [0, 2], MC: [1, 2], MR: [2, 2], BL: [0, 1], BC: [1, 1], BR: [2, 1] };

/** .scr metnini belirteçlere ayırır: boşluk/satır sonu = Enter; (...) LISP ifadesi tek belirteç */
export function parseScript(text) {
  const toks = [];
  let cur = '', i = 0;
  const lines = String(text ?? '').replace(/\r\n?/g, '\n'); // \r\n, \n ve tek \r satır sonları
  while (i < lines.length) {
    const ch = lines[i];
    if (cur === '' && ch === ';' && (i === 0 || lines[i - 1] === '\n')) { while (i < lines.length && lines[i] !== '\n') i++; i++; continue; }
    if (cur === '' && ch === '(') {
      let depth = 0, j = i, inStr = false;
      for (; j < lines.length; j++) {
        const c = lines[j];
        if (inStr) { if (c === '\\') j++; else if (c === '"') inStr = false; continue; }
        if (c === '"') inStr = true; else if (c === '(') depth++; else if (c === ')') { depth--; if (depth === 0) break; }
      }
      toks.push({ lisp: lines.slice(i, j + 1) });
      i = j + 1;
      if (lines[i] === ' ' || lines[i] === '\n') i++;
      continue;
    }
    if (ch === ' ' || ch === '\n') { toks.push(cur); cur = ''; i++; continue; }
    cur += ch; i++;
  }
  if (cur) toks.push(cur);
  return toks;
}

export class CommandEngine {
  /** host: { doc, editor, app, getPoint(prompt, base), getSelection(prompt), evalLisp(src), runLispCommand(name), lastPoint, prevSelection } */
  constructor(host) { this.host = host; this.q = []; }

  get doc() { return this.host.doc; }
  get ed() { return this.host.editor; }

  async run(tokens) {
    const saved = this.q;
    this.q = tokens.flat ? [...tokens] : tokens;
    try {
      while (this.q.length) {
        const t = this.q.shift();
        if (t == null || t === '') continue;
        if (typeof t === 'object' && t.lisp) { await this.host.evalLisp(t.lisp); continue; }
        if (typeof t !== 'string') throw new LispError('komut adı bekleniyordu: ' + String(t));
        try { await this.exec(t); } catch (err) { if (!err?.scrCancel) throw err; } // d2x/actrec: "^C" yalnız o komutu iptal eder
      }
    } finally { this.q = saved; }
  }

  peek() { return this.q[0]; }
  next() { const t = this.q.shift(); if (t && typeof t === 'object' && t.lisp) return this.host.evalLisp(t.lisp); if (t === '^C') throw Object.assign(new LispError('*İptal*'), { scrCancel: true }); return t; }
  isEnd(t) { return t === undefined || t === '' || t === null; }

  async point(base = null, prompt = 'Nokta: ') {
    let t = await this.next();
    if (t === undefined || t === PAUSE) {
      t = await this.host.getPoint(prompt, base);
      if (t == null) throw new LispError('*İptal*');
      if (typeof t === 'string') return this.parsePoint(t, base);
    }
    if (Array.isArray(t)) { const p = toPoint(t); this.host.lastPoint = p; return p; }
    if (typeof t === 'string') return this.parsePoint(t, base);
    throw new LispError('nokta bekleniyordu: ' + String(t));
  }

  parsePoint(s, base) {
    const b = base || this.host.lastPoint || [0, 0, 0];
    const v = s.trim().replace(/\s+/g, '').replace(/^(@?)\*/, '$1'); // "*x,y": dünya koordinatı (AutoCAD; motor UCS kullanmaz)
    let m, p = null;
    if ((m = v.match(/^@(-?[\d.]+)<(-?[\d.]+)$/))) p = [b[0] + +m[1] * Math.cos(+m[2] * D2R), b[1] + +m[1] * Math.sin(+m[2] * D2R), b[2] || 0];
    else if ((m = v.match(/^@(-?[\d.]+),(-?[\d.]+)(?:,(-?[\d.]+))?$/))) p = [b[0] + +m[1], b[1] + +m[2], (b[2] || 0) + (+m[3] || 0)];
    else if ((m = v.match(/^(-?[\d.]+),(-?[\d.]+)(?:,(-?[\d.]+))?$/))) p = [+m[1], +m[2], +m[3] || 0];
    else if ((m = v.match(/^(-?[\d.]+)<(-?[\d.]+)$/))) p = [+m[1] * Math.cos(+m[2] * D2R), +m[1] * Math.sin(+m[2] * D2R), 0];
    if (!p || p.some((x) => isNaN(x))) throw new LispError(`geçersiz nokta: "${s}"`);
    this.host.lastPoint = p;
    return p;
  }

  async number(prompt = 'Değer: ') {
    let t = await this.next();
    if (t === undefined || t === PAUSE) { t = await this.host.getString(prompt); if (t == null) throw new LispError('*İptal*'); }
    if (typeof t === 'bigint' || typeof t === 'number') return Number(t);
    const v = Number(String(t).replace(',', '.'));
    if (isNaN(v)) throw new LispError(`sayı bekleniyordu: "${t}"`);
    return v;
  }

  async text(prompt = 'Metin: ') {
    let t = await this.next();
    if (t === undefined || t === PAUSE) { t = await this.host.getString(prompt, true); if (t == null) throw new LispError('*İptal*'); }
    return String(t);
  }

  async selection() {
    const ids = new Set();
    for (;;) {
      const t = this.q.length ? await this.next() : undefined;
      if (t === undefined) { if (!ids.size) { const s = await this.host.getSelection('Nesneleri seçin (Enter: bitir): '); for (const id of s || []) ids.add(id); } break; }
      if (t === '' || t === null) break;
      if (t === PAUSE) { const s = await this.host.getSelection('Nesneleri seçin (Enter: bitir): '); for (const id of s || []) ids.add(id); continue; }
      if (t instanceof PickSet) t.ids.forEach((id) => ids.add(id));
      else if (t instanceof Ename) ids.add(t.id);
      else if (Array.isArray(t)) { const p = toPoint(t); const id = this.ed.hitTest(p[0], p[1], this.ed.tol(8)); if (id != null) ids.add(id); }
      else if (typeof t === 'string') {
        const u = t.toUpperCase();
        if (u === 'L' || u === 'LAST') { const o = this.doc.order; if (o.length) ids.add(o[o.length - 1]); }
        else if (u === 'P' || u === 'PREVIOUS') (this.host.prevSelection || []).forEach((id) => ids.add(id));
        else if (u === 'ALL' || u === 'TÜMÜ') this.doc.order.forEach((id) => ids.add(id));
        else if (u === 'W' || u === 'C') { const p = await this.point(), q = await this.point(); this.ed.boxSelect([Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])], u === 'C').forEach((id) => ids.add(id)); }
        else { const p = this.parsePoint(t); const id = this.ed.hitTest(p[0], p[1], this.ed.tol(8)); if (id != null) ids.add(id); }
      }
    }
    const out = [...ids].filter((id) => this.doc.items.has(id));
    this.host.prevSelection = out;
    return out;
  }

  props() { return this.ed.newEntityProps(); }
  add(label, ents) { return this.doc.addEntities(label, ents); }

  async exec(raw) {
    const name = raw.toUpperCase().replace(/^[_.]+/, '').replace(/^[_.]+/, '');
    const n = name.replace(/^-/, '');
    const ed = this.ed;
    for (const hk of EXT.scriptHooks || []) if (hk.pre && await hk.pre(raw, this)) return; // d2x/actrec: makro oynatma
    switch (n) {
      case 'LINE': case 'L': {
        let prev = await this.point(null, 'İlk nokta: '); const first = prev;
        for (;;) {
          const t = this.peek();
          if (this.isEnd(t)) { this.q.shift(); return; }
          if (typeof t === 'string' && /^[CcKk]$/.test(t)) { this.q.shift(); this.add('Çizgi', [{ type: 'LINE', ...this.props(), startPoint: xyz(prev), endPoint: xyz(first) }]); return; }
          const p = await this.point(prev, 'Sonraki nokta: ');
          this.add('Çizgi', [{ type: 'LINE', ...this.props(), startPoint: xyz(prev), endPoint: xyz(p) }]);
          prev = p;
        }
      }
      case 'PLINE': case 'PL': {
        const pts = [await this.point(null, 'Başlangıç: ')];
        let closed = false, width = 0;
        for (;;) {
          const t = this.peek();
          if (this.isEnd(t)) { this.q.shift(); break; }
          if (typeof t === 'string' && /^[CcKk]$/.test(t)) { this.q.shift(); closed = true; break; }
          if (typeof t === 'string' && /^[Ww]$/.test(t)) { this.q.shift(); width = await this.number(); await this.number(); continue; }
          pts.push(await this.point(pts[pts.length - 1]));
        }
        if (pts.length > 1) this.add('Polyline', [{ type: 'LWPOLYLINE', ...this.props(), flag: closed ? 1 : 0, constantWidth: width, vertices: pts.map((p) => ({ x: p[0], y: p[1], bulge: 0 })) }]);
        return;
      }
      case 'RECTANG': case 'RECTANGLE': case 'REC': {
        const a = await this.point(); const b = await this.point(a);
        this.add('Dikdörtgen', [{ type: 'LWPOLYLINE', ...this.props(), flag: 1, constantWidth: 0, vertices: [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]].map(([x, y]) => ({ x, y, bulge: 0 })) }]);
        return;
      }
      case 'POLYGON': case 'POL': {
        const sides = Math.max(3, Math.round(await this.number())); const c = await this.point();
        let mode = 'I'; if (typeof this.peek() === 'string' && /^[IiCc]$/.test(this.peek())) mode = String(this.next()).toUpperCase();
        const r0 = await this.number(); const r = mode === 'C' ? r0 / Math.cos(Math.PI / sides) : r0;
        const v = []; for (let i = 0; i < sides; i++) { const a = Math.PI / 2 + (i * 2 * Math.PI) / sides; v.push({ x: c[0] + r * Math.cos(a), y: c[1] + r * Math.sin(a), bulge: 0 }); }
        this.add('Çokgen', [{ type: 'LWPOLYLINE', ...this.props(), flag: 1, vertices: v }]);
        return;
      }
      case 'CIRCLE': case 'C': {
        const c = await this.point(null, 'Merkez: ');
        let t = this.peek(), r;
        if (typeof t === 'string' && /^[DdÇç]$/.test(t)) { this.q.shift(); r = (await this.number()) / 2; }
        else if (Array.isArray(t) || (typeof t === 'string' && /[,<@]/.test(t))) { const p = await this.point(c); r = Math.hypot(p[0] - c[0], p[1] - c[1]); }
        else r = await this.number('Yarıçap: ');
        this.add('Daire', [{ type: 'CIRCLE', ...this.props(), center: xyz(c), radius: r, extrusionDirection: { x: 0, y: 0, z: 1 } }]);
        return;
      }
      case 'ARC': case 'A': {
        const p1 = await this.point(), p2 = await this.point(p1), p3 = await this.point(p2);
        const cc = circum(p1, p2, p3); if (!cc) throw new LispError('yay: noktalar doğrusal');
        const ccw = (p2[0] - p1[0]) * (p3[1] - p1[1]) - (p2[1] - p1[1]) * (p3[0] - p1[0]) > 0;
        const a1 = Math.atan2(p1[1] - cc[1], p1[0] - cc[0]), a3 = Math.atan2(p3[1] - cc[1], p3[0] - cc[0]);
        this.add('Yay', [{ type: 'ARC', ...this.props(), center: { x: cc[0], y: cc[1], z: 0 }, radius: cc[2], startAngle: ccw ? a1 : a3, endAngle: ccw ? a3 : a1, extrusionDirection: { x: 0, y: 0, z: 1 } }]);
        return;
      }
      case 'POINT': case 'PO': { const p = await this.point(); this.add('Nokta', [{ type: 'POINT', ...this.props(), position: xyz(p) }]); return; }
      case 'TEXT': case 'DTEXT': case 'DT': {
        let ha = 0, va = 0;
        let t = this.peek();
        if (typeof t === 'string' && /^(J|JUSTIFY|Y|YASLA)$/i.test(t)) { this.q.shift(); const j = String(await this.next()).toUpperCase(); [ha, va] = JUST[j] || [0, 0]; }
        else if (typeof t === 'string' && JUST[t.toUpperCase()] && !/[,<@]/.test(t)) { this.q.shift(); [ha, va] = JUST[t.toUpperCase()]; }
        const p = await this.point(null, 'Başlangıç noktası: ');
        const h = await this.number('Yükseklik: ');
        const rot = await this.number('Açı: ');
        const s = await this.text('Metin: ');
        const P = { x: p[0], y: p[1] };
        this.add('Yazı', [{ type: 'TEXT', ...this.props(), text: s, startPoint: P, endPoint: ha || va ? { ...P } : { x: 0, y: 0 }, textHeight: h, rotation: rot * D2R, xScale: 1, halign: ha, valign: va, styleName: 'Standard' }]);
        return;
      }
      case 'ERASE': case 'E': { const ids = await this.selection(); this.doc.deleteIds('Sil', ids); return; }
      case 'MOVE': case 'M': case 'COPY': case 'CO': case 'CP': {
        const ids = await this.selection(); const b = await this.point(); const d = await this.point(b);
        this.doc.transformIds(n.startsWith('M') ? 'Taşı' : 'Kopyala', ids, translate(d[0] - b[0], d[1] - b[1]), !n.startsWith('M'));
        if (!n.startsWith('M') && this.isEnd(this.peek()) && this.q.length) this.q.shift();
        return;
      }
      case 'ROTATE': case 'RO': {
        const ids = await this.selection(); const b = await this.point(); const a = (await this.number('Açı: ')) * D2R;
        this.doc.transformIds('Döndür', ids, mul(translate(b[0], b[1]), mul(rotate(a), translate(-b[0], -b[1]))));
        return;
      }
      case 'SCALE': case 'SC': {
        const ids = await this.selection(); const b = await this.point(); const f = await this.number('Ölçek: ');
        this.doc.transformIds('Ölçekle', ids, mul(translate(b[0], b[1]), mul(scale(f, f), translate(-b[0], -b[1]))));
        return;
      }
      case 'MIRROR': case 'MI': {
        const ids = await this.selection(); const p1 = await this.point(), p2 = await this.point(p1);
        let del = false; const t = this.peek(); if (typeof t === 'string' && /^[YyEeNnHh]$/.test(t)) { this.q.shift(); del = /^[YyEe]$/.test(t); } else if (t === '') this.q.shift();
        const a = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]), c = Math.cos(2 * a), s = Math.sin(2 * a);
        this.doc.transformIds('Aynala', ids, mul(translate(p1[0], p1[1]), mul([c, s, s, -c, 0, 0], translate(-p1[0], -p1[1]))), !del);
        return;
      }
      case 'EXPLODE': case 'X': {
        const ids = await this.selection();
        for (const id of ids) { const it = this.doc.items.get(id); const parts = it && explodeEntity(this.doc, it.e); if (parts?.length) { this.doc.deleteIds('Parçala', [id]); this.add('Parçala', parts); } }
        return;
      }
      case 'CHPROP': case 'CHANGE': case 'CH': {
        const ids = await this.selection();
        if (n === 'CHANGE' && typeof this.peek() === 'string' && /^P$/i.test(this.peek())) this.q.shift();
        for (;;) {
          const t = await this.next();
          if (this.isEnd(t)) break;
          const k = String(t).toUpperCase();
          if (k === 'LA' || k === 'LAYER') { const v = await this.text(); if (!this.doc.layers.has(v)) this.doc.addLayer(v); this.doc.modifyIds('Katman', ids, (e) => { e.layer = v; }); }
          else if (k === 'C' || k === 'COLOR') { const v = colorOf(await this.text()); this.doc.modifyIds('Renk', ids, (e) => { e.colorIndex = v; delete e.color; }); }
          else if (k === 'LT' || k === 'LTYPE') { const v = await this.text(); this.doc.modifyIds('Çizgi tipi', ids, (e) => { e.lineType = v.toUpperCase(); }); }
          else if (k === 'S' || k === 'LTSCALE') { const v = await this.number(); this.doc.modifyIds('Tip ölçeği', ids, (e) => { e.lineTypeScale = v; }); }
          else throw new LispError(`CHPROP: bilinmeyen özellik "${t}"`);
        }
        return;
      }
      case 'LAYER': case 'LA': {
        for (;;) {
          const t = await this.next();
          if (this.isEnd(t)) break;
          const k = String(t).toUpperCase();
          const names = async () => String(await this.text()).split(',').map((s) => s.trim()).filter(Boolean);
          const match = (pat) => [...this.doc.layers.values()].filter((L) => pat.some((p) => wc(L.name, p)));
          if (k === 'M' || k === 'MAKE') { const v = await this.text(); this.doc.addLayer(v); ed.currentLayer = v; }
          else if (k === 'S' || k === 'SET') { const v = await this.text(); if (!this.doc.layers.has(v)) throw new LispError('katman yok: ' + v); ed.currentLayer = v; }
          else if (k === 'N' || k === 'NEW') for (const v of await names()) this.doc.addLayer(v);
          else if (k === 'C' || k === 'COLOR') { const col = colorOf(await this.text()); const ls = match(await names()); for (const L of ls) L.color = ACI[col] || L.color; }
          else if (k === 'LT' || k === 'LTYPE') { const lt = (await this.text()).toUpperCase(); for (const L of match(await names())) L.lt = lt; }
          else if (k === 'ON') for (const L of match(await names())) L.off = false;
          else if (k === 'OFF') for (const L of match(await names())) L.off = true;
          else if (k === 'F' || k === 'FREEZE') for (const L of match(await names())) L.frozen = true;
          else if (k === 'T' || k === 'THAW') for (const L of match(await names())) L.frozen = false;
          else if (k === 'LO' || k === 'LOCK') for (const L of match(await names())) L.locked = true;
          else if (k === 'U' || k === 'UNLOCK') for (const L of match(await names())) L.locked = false;
          else throw new LispError(`LAYER: bilinmeyen seçenek "${t}"`);
        }
        this.host.app?.onLayers?.(); this.host.app?.renderer.request();
        return;
      }
      case 'INSERT': case 'I': case 'DDINSERT': {
        const name = await this.text('Blok adı: ');
        if (!this.doc.blocks.has(name)) { if (SYMBOLS.find((s) => s.name === name.toUpperCase())) ensureSymbolBlock(this.doc, name.toUpperCase()); else throw new LispError('blok bulunamadı: ' + name); }
        const bname = this.doc.blocks.has(name) ? name : name.toUpperCase();
        const p = await this.point();
        const xs = this.isEnd(this.peek()) ? (this.q.shift(), 1) : await this.number();
        const ys = this.isEnd(this.peek()) ? (this.q.shift(), xs) : await this.number();
        const rot = this.isEnd(this.peek()) ? (this.q.shift(), 0) : await this.number();
        this.add('Blok ekle', [{ type: 'INSERT', ...this.props(), name: bname, insertionPoint: xyz(p), xScale: xs, yScale: ys, zScale: xs, rotation: rot * D2R, columnCount: 1, rowCount: 1 }]);
        return;
      }
      case 'DIMLINEAR': case 'DLI': case 'DIMALIGNED': case 'DAL': {
        const p1 = await this.point(), p2 = await this.point(p1), c = await this.point(p2);
        const aligned = n === 'DIMALIGNED' || n === 'DAL';
        const rot = aligned ? 0 : Math.abs(c[1] - (p1[1] + p2[1]) / 2) >= Math.abs(c[0] - (p1[0] + p2[0]) / 2) ? 0 : Math.PI / 2;
        const h = this.host.app?.dimTextHeight || this.host.app?.textHeight || ed.defaultTextHeight();
        this.add('Ölçü', [{ type: 'DIMENSION', _native: true, ...this.props(), dimensionType: aligned ? 1 : 0, rotationAngle: rot, subDefinitionPoint1: xyz(p1), subDefinitionPoint2: xyz(p2), definitionPoint: xyz(c), text: '', _dimTxt: h, _dimAsz: h, _prec: this.doc.units === 4 ? 0 : 2, _dsep: ',' }]);
        return;
      }
      case 'ZOOM': case 'Z': {
        const t = String(await this.next() ?? 'E').toUpperCase();
        if (t === 'W' || t === 'WINDOW') { const a = await this.point(), b = await this.point(); this.host.app?.renderer.zoomBox([Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]); }
        else this.host.app?.renderer.zoomExtents();
        return;
      }
      case 'UNDO': { // sayı | BEgin | End | Mark | Back | Auto | Control (undomem.js)
        try { await runUndoTokens(this.doc, () => this.next(), [this.doc]); } catch (err) { throw new LispError(err.message); }
        return;
      }
      case 'U': this.doc.undo(); return;
      case 'REDO': this.doc.redo(); return;
      case 'REGEN': case 'REDRAW': case 'REGENALL': this.host.app?.renderer.request(); return;
      case 'OSNAP': case 'OS': {
        const t = await this.next();
        const m = parseModeList(t); // "END,MID,PER" → sürekli yakalama türleri (OSMODE)
        if (m && 'osmode' in ed) ed.osmode = m;
        ed.osnap = !/^(NONE|OFF|0)$/i.test(String(t ?? ''));
        return;
      }
      case 'ORTHO': { const t = await this.next(); ed.ortho = /^(ON|1)$/i.test(String(t)); return; }
      case 'QSAVE': case 'SAVE': this.host.app?.save?.(); return;
      default: {
        if (await this.host.runLispCommand?.(n)) return;
        for (const hk of EXT.scriptHooks || []) if (hk.fallback && await hk.fallback(raw, this)) return; // d2x/actrec: düzenleyici komutları
        throw new LispError(`bilinmeyen komut: ${raw}`);
      }
    }
  }
}

function xyz(p) { return { x: p[0], y: p[1], z: p[2] || 0 }; }
function colorOf(v) {
  const s = String(v).trim().toUpperCase();
  if (COLOR_NAMES[s] !== undefined) return COLOR_NAMES[s];
  const n = Number(s);
  if (Number.isInteger(n) && n >= 0 && n <= 256) return n;
  throw new LispError('geçersiz renk: ' + v);
}
function wc(name, pat) {
  const re = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
  return re.test(name);
}
function circum(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = a[0] ** 2 + a[1] ** 2, b2 = b[0] ** 2 + b[1] ** 2, c2 = c[0] ** 2 + c[1] ** 2;
  const ux = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const uy = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return [ux, uy, Math.hypot(a[0] - ux, a[1] - uy)];
}
export { toNum };
