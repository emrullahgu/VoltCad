// Komut motoru: AutoLISP (command ...) çağrıları ve .scr betikleri için AutoCAD komut satırı sözdizimi
import { Ename, PickSet, PAUSE, LispError, toNum, toPoint } from './lisp.js';
import { translate, rotate, mul, scale } from './geometry.js';
import { transformEntity } from './document.js';
import { ensureSymbolBlock, SYMBOLS } from './symbols.js';
import { explodeEntity } from './modify.js';
import { ACI, setLayerColor } from './colors.js';
import { runUndoTokens } from './undomem.js';
import { parseModeList } from './snaps.js';
import { parseOnOff, parseSnapGridOpt } from './tracking.js'; // Ü1.8
import { SYSVARS } from './sysvars.js';
import { registry as EXT } from './ext-api.js';
import { t } from './i18n.js';
import { SELECT_KW, allIds, lastId, groupIds } from './selectobj.js'; // Ü3.2
import { matchKeyword } from './prompt.js';
import { parseEntityColor, parseEntityLw, parseEntityLtype, applyValues } from './props/chprop.js';
import { parseTrans, celFromLw } from './props/common.js';
import { builtinLtypes, addLtypes, parseLin } from './ltypelib.js';
import { tableTx } from './tabletx.js';
import { addArea } from './selection.js'; // Ü3.4
import { polySelect, ptsBox } from './selectgeom.js';
import { pgpState, lookupDefault, upName } from './cmdline/pgp.js'; // Ü1.3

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
    if (cur === '' && ch === '"') { // tırnaklı değer ("Oda planı.dwg"): içindeki boşluk Enter sayılmaz; tırnaklar değere girmez
      const j = lines.indexOf('"', i + 1), nl = lines.indexOf('\n', i);
      const after = lines[j + 1];
      if (j > i && (nl < 0 || j < nl) && (after === undefined || after === ' ' || after === '\n')) {
        toks.push(lines.slice(i + 1, j)); i = j + 2; continue;
      }
    }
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

  /** Ü1.1: Esc çalışan betiği keser (sıradaki belirteçte "*İptal*"); iç içe çalıştırmaların hepsi durur */
  abort() { if (this.depth) this.aborted = true; }
  get running() { return (this.depth | 0) > 0; }

  async run(tokens) {
    const saved = this.q;
    this.q = tokens.flat ? [...tokens] : tokens;
    this.depth = (this.depth | 0) + 1;
    let tick = Date.now();
    try {
      while (this.q.length) {
        if (this.aborted) throw Object.assign(new LispError('*İptal*'), { lispCancel: true });
        // uzun betik olay döngüsünü kilitlemesin: ~50 ms'de bir nefes (Esc tuşu işlenebilsin)
        if (Date.now() - tick > 50) { await new Promise((r) => setTimeout(r, 0)); tick = Date.now(); if (this.aborted) continue; }
        const tk = this.q.shift();
        if (tk == null || tk === '') continue;
        if (typeof tk === 'object' && tk.lisp) { await this.host.evalLisp(tk.lisp); continue; }
        if (typeof tk !== 'string') throw new LispError(t('komut adı bekleniyordu: {tok}', { tok: String(tk) }));
        try { await this.exec(tk); } catch (err) { if (!err?.scrCancel) throw err; } // d2x/actrec: "^C" yalnız o komutu iptal eder
      }
    } finally {
      this.q = saved;
      this.depth--;
      if (!this.depth) this.aborted = false;
    }
  }

  peek() { return this.q[0]; }
  next() { const tk = this.q.shift(); if (tk && typeof tk === 'object' && tk.lisp) return this.host.evalLisp(tk.lisp); if (tk === '^C') throw Object.assign(new LispError('*İptal*'), { scrCancel: true }); return tk; }
  isEnd(tk) { return tk === undefined || tk === '' || tk === null; }

  async point(base = null, prompt = t('Nokta: ')) {
    let tk = await this.next();
    if (tk === undefined || tk === PAUSE) {
      tk = await this.host.getPoint(prompt, base);
      if (tk == null) throw new LispError('*İptal*');
      if (typeof tk === 'string') return this.parsePoint(tk, base);
    }
    if (Array.isArray(tk)) { const p = toPoint(tk); this.host.lastPoint = p; return p; }
    if (typeof tk === 'string') return this.parsePoint(tk, base);
    throw new LispError(t('nokta bekleniyordu: {tok}', { tok: String(tk) }));
  }

  parsePoint(s, base) {
    const b = base || this.host.lastPoint || [0, 0, 0];
    const v = s.trim().replace(/\s+/g, '').replace(/^(@?)\*/, '$1'); // "*x,y": dünya koordinatı (AutoCAD; motor UCS kullanmaz)
    let m, p = null;
    if ((m = v.match(/^@(-?[\d.]+)<(-?[\d.]+)$/))) p = [b[0] + +m[1] * Math.cos(+m[2] * D2R), b[1] + +m[1] * Math.sin(+m[2] * D2R), b[2] || 0];
    else if ((m = v.match(/^@(-?[\d.]+),(-?[\d.]+)(?:,(-?[\d.]+))?$/))) p = [b[0] + +m[1], b[1] + +m[2], (b[2] || 0) + (+m[3] || 0)];
    else if ((m = v.match(/^(-?[\d.]+),(-?[\d.]+)(?:,(-?[\d.]+))?$/))) p = [+m[1], +m[2], +m[3] || 0];
    else if ((m = v.match(/^(-?[\d.]+)<(-?[\d.]+)$/))) p = [+m[1] * Math.cos(+m[2] * D2R), +m[1] * Math.sin(+m[2] * D2R), 0];
    if (!p || p.some((x) => isNaN(x))) throw new LispError(t('geçersiz nokta: "{s}"', { s }));
    this.host.lastPoint = p;
    return p;
  }

  async number(prompt = t('Değer: ')) {
    let tk = await this.next();
    if (tk === undefined || tk === PAUSE) { tk = await this.host.getString(prompt); if (tk == null) throw new LispError('*İptal*'); }
    if (typeof tk === 'bigint' || typeof tk === 'number') return Number(tk);
    const v = Number(String(tk).replace(',', '.'));
    if (isNaN(v)) throw new LispError(t('sayı bekleniyordu: "{tok}"', { tok: tk }));
    return v;
  }

  async text(prompt = t('Metin: ')) {
    let tk = await this.next();
    if (tk === undefined || tk === PAUSE) { tk = await this.host.getString(prompt, true); if (tk == null) throw new LispError('*İptal*'); }
    return String(tk);
  }

  /**
   * Seçim istemi: etkileşimli istemle aynı seçenekler (src/selectobj.js) — W, C, BOX, F, WP, CP, G, ALL, L, P, A, R, U, SI…
   * Dönüş: kimlikler; .areas: kesişen pencere/çokgenle seçilenler (Map kimlik → kutu) — ESNET kullanır.
   */
  async selection() {
    const ids = new Set(), hist = [], areas = new Map();
    let mode = 'add', single = false;
    const put = (list, area = null) => {
      const old = list.map((id) => [id, areas.get(id)]);
      if (mode === 'add') {
        if (area) for (const id of list) addArea(areas, id, area);
        for (const [id, a] of list.areas || []) addArea(areas, id, a); // ekranda yapılan seçim
      }
      const l = list.filter((id) => (mode === 'remove') === ids.has(id));
      const touched = mode === 'add' && old.some(([id, a]) => areas.get(id) !== a); // zaten seçili nesneyi kesen yeni pencere de bir adımdır
      if (l.length || touched) hist.push({ l, mode, old });
      for (const id of l) if (mode === 'remove') { ids.delete(id); areas.delete(id); } else ids.add(id);
      return list.length > 0;
    };
    const at = (p) => { const id = this.ed.hitTest(p[0], p[1], this.ed.tol(8)); return id == null ? [] : [id]; };
    const ask = async () => (await this.host.getSelection(t('Nesneleri seçin (Enter: bitir): '))) || [];
    const path = async () => { const pts = []; while (!this.isEnd(this.peek())) pts.push(await this.point(pts.at(-1))); this.q.shift(); return pts; };
    for (;;) {
      const tk = this.q.length ? await this.next() : undefined;
      let got = false;
      if (tk === undefined) { if (!ids.size) put(await ask()); break; }
      if (tk === '' || tk === null) break;
      if (tk === PAUSE) got = put(await ask());
      else if (tk instanceof PickSet) got = put(tk.ids);
      else if (tk instanceof Ename) got = put([tk.id]);
      else if (Array.isArray(tk)) got = put(at(toPoint(tk)));
      else if (typeof tk === 'string') {
        const id = matchKeyword(tk, SELECT_KW)?.id;
        switch (id) {
          case 'last': { const l = lastId(this.doc); got = put(l == null ? [] : [l]); break; }
          case 'previous': got = put(this.host.prevSelection || []); break;
          case 'all': got = put(allIds(this.doc)); break;
          case 'window': got = put(...await this.boxOf(() => false)); break;
          case 'crossing': got = put(...await this.boxOf(() => true)); break;
          case 'box': got = put(...await this.boxOf((p, q) => q[0] < p[0])); break;
          case 'fence': got = put(polySelect(this.doc, await path(), 'fence')); break;
          case 'wpolygon': got = put(polySelect(this.doc, await path(), 'window')); break;
          case 'cpolygon': { const poly = await path(); got = put(polySelect(this.doc, poly, 'crossing'), Object.assign(ptsBox(poly), { poly })); break; }
          case 'group': { const n = await this.text(t('Grup adını girin')), g = groupIds(this.doc, n); if (!g) throw new LispError(t('Grup bulunamadı: {name}', { name: n })); got = put(g); break; }
          case 'add': case 'remove': mode = id; break;
          case 'undo': { const h = hist.pop(); for (const x of h?.l || []) if (h.mode === 'remove') ids.add(x); else ids.delete(x); for (const [x, a] of h?.old || []) if (a) areas.set(x, a); else areas.delete(x); break; }
          case 'single': single = true; break;
          case 'auto': case 'multiple': case 'subobject': case 'object': break;
          default: got = put(at(this.parsePoint(tk)));
        }
      }
      if (single && got) break;
    }
    const out = [...ids].filter((id) => this.doc.items.has(id));
    this.host.prevSelection = out;
    if (areas.size) out.areas = areas;
    return out;
  }
  async boxOf(crossing) {
    const p = await this.point(), q = await this.point(p);
    const box = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])], c = crossing(p, q);
    return [this.ed.boxSelect(box, c), c ? box : null];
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
        let prev = await this.point(null, t('İlk nokta: ')); const first = prev;
        for (;;) {
          const tk = this.peek();
          if (this.isEnd(tk)) { this.q.shift(); return; }
          if (typeof tk === 'string' && /^[CcKk]$/.test(tk)) { this.q.shift(); this.add(t('Çizgi'), [{ type: 'LINE', ...this.props(), startPoint: xyz(prev), endPoint: xyz(first) }]); return; }
          const p = await this.point(prev, t('Sonraki nokta: '));
          this.add(t('Çizgi'), [{ type: 'LINE', ...this.props(), startPoint: xyz(prev), endPoint: xyz(p) }]);
          prev = p;
        }
      }
      case 'PLINE': case 'PL': {
        const pts = [await this.point(null, t('Başlangıç: '))];
        let closed = false, width = 0;
        for (;;) {
          const tk = this.peek();
          if (this.isEnd(tk)) { this.q.shift(); break; }
          if (typeof tk === 'string' && /^[CcKk]$/.test(tk)) { this.q.shift(); closed = true; break; }
          if (typeof tk === 'string' && /^[Ww]$/.test(tk)) { this.q.shift(); width = await this.number(); await this.number(); continue; }
          pts.push(await this.point(pts[pts.length - 1]));
        }
        if (pts.length > 1) this.add('Polyline', [{ type: 'LWPOLYLINE', ...this.props(), flag: closed ? 1 : 0, constantWidth: width, vertices: pts.map((p) => ({ x: p[0], y: p[1], bulge: 0 })) }]);
        return;
      }
      case 'RECTANG': case 'RECTANGLE': case 'REC': {
        const a = await this.point(); const b = await this.point(a);
        this.add(t('Dikdörtgen'), [{ type: 'LWPOLYLINE', ...this.props(), flag: 1, constantWidth: 0, vertices: [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]].map(([x, y]) => ({ x, y, bulge: 0 })) }]);
        return;
      }
      case 'POLYGON': case 'POL': {
        const sides = Math.max(3, Math.round(await this.number())); const c = await this.point();
        let mode = 'I'; if (typeof this.peek() === 'string' && /^[IiCc]$/.test(this.peek())) mode = String(this.next()).toUpperCase();
        const r0 = await this.number(); const r = mode === 'C' ? r0 / Math.cos(Math.PI / sides) : r0;
        const v = []; for (let i = 0; i < sides; i++) { const a = Math.PI / 2 + (i * 2 * Math.PI) / sides; v.push({ x: c[0] + r * Math.cos(a), y: c[1] + r * Math.sin(a), bulge: 0 }); }
        this.add(t('Çokgen'), [{ type: 'LWPOLYLINE', ...this.props(), flag: 1, vertices: v }]);
        return;
      }
      case 'CIRCLE': case 'C': {
        const c = await this.point(null, t('Merkez: '));
        let tk = this.peek(), r;
        if (typeof tk === 'string' && /^[DdÇç]$/.test(tk)) { this.q.shift(); r = (await this.number()) / 2; }
        else if (Array.isArray(tk) || (typeof tk === 'string' && /[,<@]/.test(tk))) { const p = await this.point(c); r = Math.hypot(p[0] - c[0], p[1] - c[1]); }
        else r = await this.number(t('Yarıçap: '));
        this.add(t('Daire'), [{ type: 'CIRCLE', ...this.props(), center: xyz(c), radius: r, extrusionDirection: { x: 0, y: 0, z: 1 } }]);
        return;
      }
      case 'ARC': case 'A': {
        const p1 = await this.point(), p2 = await this.point(p1), p3 = await this.point(p2);
        const cc = circum(p1, p2, p3); if (!cc) throw new LispError(t('yay: noktalar doğrusal'));
        const ccw = (p2[0] - p1[0]) * (p3[1] - p1[1]) - (p2[1] - p1[1]) * (p3[0] - p1[0]) > 0;
        const a1 = Math.atan2(p1[1] - cc[1], p1[0] - cc[0]), a3 = Math.atan2(p3[1] - cc[1], p3[0] - cc[0]);
        this.add('Yay', [{ type: 'ARC', ...this.props(), center: { x: cc[0], y: cc[1], z: 0 }, radius: cc[2], startAngle: ccw ? a1 : a3, endAngle: ccw ? a3 : a1, extrusionDirection: { x: 0, y: 0, z: 1 } }]);
        return;
      }
      case 'POINT': case 'PO': { const p = await this.point(); this.add(t('Nokta'), [{ type: 'POINT', ...this.props(), position: xyz(p) }]); return; }
      case 'TEXT': case 'DTEXT': case 'DT': {
        let ha = 0, va = 0;
        let tk = this.peek();
        if (typeof tk === 'string' && /^(J|JUSTIFY|Y|YASLA)$/i.test(tk)) { this.q.shift(); const j = String(await this.next()).toUpperCase(); [ha, va] = JUST[j] || [0, 0]; }
        else if (typeof tk === 'string' && JUST[tk.toUpperCase()] && !/[,<@]/.test(tk)) { this.q.shift(); [ha, va] = JUST[tk.toUpperCase()]; }
        const p = await this.point(null, t('Başlangıç noktası: '));
        const h = await this.number(t('Yükseklik: '));
        const rot = await this.number(t('Açı: '));
        const s = await this.text(t('Metin: '));
        const P = { x: p[0], y: p[1] };
        this.add(t('Yazı'), [{ type: 'TEXT', ...this.props(), text: s, startPoint: P, endPoint: ha || va ? { ...P } : { x: 0, y: 0 }, textHeight: h, rotation: rot * D2R, xScale: 1, halign: ha, valign: va, styleName: 'Standard' }]);
        return;
      }
      case 'ERASE': case 'E': { const ids = await this.selection(); this.doc.deleteIds(t('Sil'), ids); return; }
      case 'MOVE': case 'M': case 'COPY': case 'CO': case 'CP': {
        const ids = await this.selection(); const b = await this.point(); const d = await this.point(b);
        this.doc.transformIds(n.startsWith('M') ? t('Taşı') : t('Kopyala'), ids, translate(d[0] - b[0], d[1] - b[1]), !n.startsWith('M'));
        if (!n.startsWith('M') && this.isEnd(this.peek()) && this.q.length) this.q.shift();
        return;
      }
      case 'ROTATE': case 'RO': {
        const ids = await this.selection(); const b = await this.point(); const a = (await this.number(t('Açı: '))) * D2R;
        this.doc.transformIds(t('Döndür'), ids, mul(translate(b[0], b[1]), mul(rotate(a), translate(-b[0], -b[1]))));
        return;
      }
      case 'SCALE': case 'SC': {
        const ids = await this.selection(); const b = await this.point(); const f = await this.number(t('Ölçek: '));
        this.doc.transformIds(t('Ölçekle'), ids, mul(translate(b[0], b[1]), mul(scale(f, f), translate(-b[0], -b[1]))));
        return;
      }
      case 'MIRROR': case 'MI': {
        const ids = await this.selection(); const p1 = await this.point(), p2 = await this.point(p1);
        let del = false; const tk = this.peek(); if (typeof tk === 'string' && /^[YyEeNnHh]$/.test(tk)) { this.q.shift(); del = /^[YyEe]$/.test(tk); } else if (tk === '') this.q.shift();
        const a = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]), c = Math.cos(2 * a), s = Math.sin(2 * a);
        this.doc.transformIds(t('Aynala'), ids, mul(translate(p1[0], p1[1]), mul([c, s, s, -c, 0, 0], translate(-p1[0], -p1[1]))), !del);
        return;
      }
      case 'EXPLODE': case 'X': {
        const ids = await this.selection();
        for (const id of ids) { const it = this.doc.items.get(id); const parts = it && explodeEntity(this.doc, it.e); if (parts?.length) { this.doc.deleteIds(t('Parçala'), [id]); this.add(t('Parçala'), parts); } }
        return;
      }
      case 'CHPROP': case 'CHANGE': case 'CH': {
        const ids = await this.selection();
        if (n === 'CHANGE' && typeof this.peek() === 'string' && /^P$/i.test(this.peek())) this.q.shift();
        const vals = {}; // bütün özellikler tek geri alma adımı (src/props/chprop.js)
        for (;;) {
          const tk = await this.next();
          if (this.isEnd(tk)) break;
          const k = String(tk).toUpperCase().replace(/^_/, '');
          const need = (v, s) => { if (v == null) throw new LispError(t('CHPROP: geçersiz değer "{v}"', { v: s })); return v; };
          if (k === 'LA' || k === 'LAYER') { const v = await this.text(); if (!this.doc.layers.has(v)) this.doc.addLayer(v); vals.layer = v; }
          else if (k === 'C' || k === 'COLOR') { let v = String(await this.text()); if (/^_?t(ruecolor)?$/i.test(v)) v = String(await this.text()); vals.color = need(parseEntityColor(v), v); } // Truecolor: r,g,b
          else if (k === 'LT' || k === 'LTYPE') { const v = await this.text(); vals.ltype = need(parseEntityLtype(this.doc, v), v); }
          else if (k === 'S' || k === 'LTSCALE') { const v = await this.number(); vals.ltscale = need(v > 0 ? v : null, v); }
          else if (k === 'LW' || k === 'LWEIGHT') { const v = String(await this.text()); vals.lweight = need(parseEntityLw(v), v); }
          else if (k === 'T' || k === 'THICKNESS') vals.thickness = await this.number();
          else if (k === 'TR' || k === 'TRANSPARENCY') { const v = String(await this.text()); vals.transp = need(parseTrans(v), v); }
          else throw new LispError(t('CHPROP: bilinmeyen özellik "{tok}"', { tok: tk }));
        }
        applyValues(this.doc, ids, vals);
        return;
      }
      case 'COLOR': case 'COLOUR': case 'COL': case 'LWEIGHT': case 'LW': { // betikte pencere açılmaz (AutoCAD: (command "_.COLOR" 1))
        const lw = n[0] === 'L';
        let v = await this.next();
        if (this.isEnd(v)) return;
        if (!lw && /^_?t(ruecolor)?$/i.test(v)) v = await this.text();
        v = String(v).replace(/^_/, '');
        const c = lw ? parseEntityLw(v) : parseEntityColor(Array.isArray(v) ? v.join(',') : v);
        if (c == null) throw new LispError(lw ? t('Geçersiz kalınlık: {c}', { c: v }) : t('Geçersiz renk: {v}', { v }));
        if (lw) { this.doc.header = this.doc.header || {}; this.doc.header.CELWEIGHT = celFromLw(c); } else ed.currentColor = c;
        this.host.app?.onSelection?.();
        return;
      }
      case 'LINETYPE': case 'LTYPE': case 'LT': { // -LINETYPE: Load (yerleşik kitaplık; dosya adı okunur ama kullanılmaz), Create, Set
        for (;;) {
          const tk = await this.next();
          if (this.isEnd(tk)) break;
          const k = String(tk).toUpperCase().replace(/^_/, '');
          if (k === 'L' || k === 'LOAD') {
            const pat = String(await this.text());
            if (typeof this.peek() === 'string') this.q.shift(); // çizgi tipi dosyası (acad.lin …)
            const defs = builtinLtypes().filter((d) => pat.split(',').some((p) => wc(d.name, p.trim())));
            if (!defs.length && !this.doc.ltypes.has(pat.toUpperCase())) throw new LispError(t('Kitaplıkta eşleşen çizgi tipi yok: {v}', { v: pat }));
            tableTx({ doc: this.doc }, t('Çizgi tipi yükle'), () => addLtypes(this.doc, defs));
            if (typeof this.peek() === 'string' && /^_?(Y|YES|N|NO)$/i.test(this.peek())) this.q.shift(); // "yeniden yüklensin mi"
          } else if (k === 'S' || k === 'SET') {
            const v = String(await this.text());
            const lib = parseEntityLtype(this.doc, v) ? null : builtinLtypes().filter((d) => d.name.toUpperCase() === v.toUpperCase()); // etkileşimli komut gibi: yüklü değilse kitaplıktan
            if (lib?.length) tableTx({ doc: this.doc }, t('Çizgi tipi yükle'), () => addLtypes(this.doc, lib));
            if (!parseEntityLtype(this.doc, v)) throw new LispError(t('Çizgi tipi çizimde yok: {c}', { c: v }));
            this.doc.header = this.doc.header || {}; this.doc.header.CELTYPE = v.toUpperCase();
          } else if (k === 'C' || k === 'CREATE') {
            const name = String(await this.text());
            if (typeof this.peek() === 'string' && /\.lin$/i.test(this.peek())) this.q.shift();
            const desc = String(await this.text()), p = parseLin(`*${name},${desc}\n${/^a\s*,/i.test(String(this.peek())) ? '' : 'A,'}${await this.text()}`);
            if (!p.defs.length) throw new LispError(p.errors[0]?.message || t('Desen uzunluğu sıfır olamaz.'));
            tableTx({ doc: this.doc }, t('Çizgi tipi yükle'), () => addLtypes(this.doc, p.defs));
          } else throw new LispError(t('LINETYPE: bilinmeyen seçenek "{tok}"', { tok: tk }));
        }
        return;
      }
      case 'LAYER': case 'LA': {
        for (;;) {
          const tk = await this.next();
          if (this.isEnd(tk)) break;
          const k = String(tk).toUpperCase();
          const names = async () => String(await this.text()).split(',').map((s) => s.trim()).filter(Boolean);
          const match = (pat) => [...this.doc.layers.values()].filter((L) => pat.some((p) => wc(L.name, p)));
          if (k === 'M' || k === 'MAKE') { const v = await this.text(); this.doc.addLayer(v); ed.currentLayer = v; }
          else if (k === 'S' || k === 'SET') { const v = await this.text(); if (!this.doc.layers.has(v)) throw new LispError(t('katman yok: {name}', { name: v })); ed.currentLayer = v; }
          else if (k === 'N' || k === 'NEW') for (const v of await names()) this.doc.addLayer(v);
          else if (k === 'C' || k === 'COLOR') { const col = colorOf(await this.text()); const ls = match(await names()); for (const L of ls) if (ACI[col]) setLayerColor(L, ACI[col], col); }
          else if (k === 'LT' || k === 'LTYPE') { const lt = (await this.text()).toUpperCase(); for (const L of match(await names())) L.lt = lt; }
          else if (k === 'ON') for (const L of match(await names())) L.off = false;
          else if (k === 'OFF') for (const L of match(await names())) L.off = true;
          else if (k === 'F' || k === 'FREEZE') for (const L of match(await names())) L.frozen = true;
          else if (k === 'T' || k === 'THAW') for (const L of match(await names())) L.frozen = false;
          else if (k === 'LO' || k === 'LOCK') for (const L of match(await names())) L.locked = true;
          else if (k === 'U' || k === 'UNLOCK') for (const L of match(await names())) L.locked = false;
          else throw new LispError(t('LAYER: bilinmeyen seçenek "{tok}"', { tok: tk }));
        }
        this.host.app?.onLayers?.(); this.host.app?.renderer.request();
        return;
      }
      case 'INSERT': case 'I': case 'DDINSERT': {
        const name = await this.text(t('Blok adı: '));
        if (!this.doc.blocks.has(name)) { if (SYMBOLS.find((s) => s.name === name.toUpperCase())) ensureSymbolBlock(this.doc, name.toUpperCase()); else throw new LispError(t('blok bulunamadı: {name}', { name })); }
        const bname = this.doc.blocks.has(name) ? name : name.toUpperCase();
        const p = await this.point();
        const xs = this.isEnd(this.peek()) ? (this.q.shift(), 1) : await this.number();
        const ys = this.isEnd(this.peek()) ? (this.q.shift(), xs) : await this.number();
        const rot = this.isEnd(this.peek()) ? (this.q.shift(), 0) : await this.number();
        this.add(t('Blok ekle'), [{ type: 'INSERT', ...this.props(), name: bname, insertionPoint: xyz(p), xScale: xs, yScale: ys, zScale: xs, rotation: rot * D2R, columnCount: 1, rowCount: 1 }]);
        return;
      }
      case 'DIMLINEAR': case 'DLI': case 'DIMALIGNED': case 'DAL': {
        const p1 = await this.point(), p2 = await this.point(p1), c = await this.point(p2);
        const aligned = n === 'DIMALIGNED' || n === 'DAL';
        const rot = aligned ? 0 : Math.abs(c[1] - (p1[1] + p2[1]) / 2) >= Math.abs(c[0] - (p1[0] + p2[0]) / 2) ? 0 : Math.PI / 2;
        const h = this.host.app?.dimTextHeight || this.host.app?.textHeight || ed.defaultTextHeight();
        this.add(t('Ölçü'), [{ type: 'DIMENSION', _native: true, ...this.props(), dimensionType: aligned ? 1 : 0, rotationAngle: rot, subDefinitionPoint1: xyz(p1), subDefinitionPoint2: xyz(p2), definitionPoint: xyz(c), text: '', _dimTxt: h, _dimAsz: h, _prec: this.doc.units === 4 ? 0 : 2, _dsep: ',' }]);
        return;
      }
      case 'ZOOM': case 'Z': {
        const tk = String(await this.next() ?? 'E').toUpperCase();
        if (tk === 'W' || tk === 'WINDOW') { const a = await this.point(), b = await this.point(); this.host.app?.renderer.zoomBox([Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]); }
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
        const tk = await this.next();
        const m = parseModeList(tk); // "END,MID,PER" → sürekli yakalama türleri (OSMODE)
        if (m && 'osmode' in ed) ed.osmode = m;
        ed.osnap = !/^(NONE|OFF|0)$/i.test(String(tk ?? ''));
        return;
      }
      case 'ORTHO': { const tk = await this.next(); ed.ortho = parseOnOff(tk) === true; if (ed.ortho) ed.polar = false; return; } // Ü1.8: Ortho açılınca Polar kapanır
      case 'SNAP': case 'GRID': { // Ü1.8: betikte tek belirteçli biçim (SNAP 10 / SNAP ON / GRID OFF / GRID 2X)
        const tk = await this.next(), o = parseSnapGridOpt(tk, n), on = n === 'SNAP' ? 'SNAPMODE' : 'GRIDMODE', un = n === 'SNAP' ? 'SNAPUNIT' : 'GRIDUNIT';
        const c = { editor: ed, app: this.host.app, doc: this.doc };
        if (o.kind === 'on' || o.kind === 'off') SYSVARS.set(on, o.kind === 'on' ? 1 : 0, { ctx: c, source: 'script' });
        else if (o.kind === 'spacing') { const su = SYSVARS.get('SNAPUNIT', c) || [10, 10]; SYSVARS.set(un, o.times != null ? [su[0] * o.times, su[1] * o.times] : [o.value, o.value], { ctx: c, source: 'script' }); SYSVARS.set(on, 1, { ctx: c, source: 'script' }); }
        else if (o.kind === 'snap' && n === 'GRID') SYSVARS.set('GRIDUNIT', [0, 0], { ctx: c, source: 'script' });
        else throw new LispError(`${n}: ${tk}`);
        return;
      }
      case 'QSAVE': case 'SAVE': await this.host.app?.save?.(); return; // Ü0 Y-3: onay sorusu beklenir
      case 'SAVEAS': { // Ü2.5: SAVEAS biçim dosya (FILEDIA'dan bağımsız, AutoCAD betiklerindeki gibi)
        if (!this.host.app?.saveAsScript) throw new LispError(t('Bu ortamda dosya işlemi yok.'));
        const fmt = await this.text(t('Dosya biçimi: ')), file = await this.text(t('Dosya adı: '));
        await this.host.app.saveAsScript(fmt, file); return;
      }
      default: {
        { // Ü1.3: acad.pgp takma adı (kullanıcı → varsayılan) → hedef komutla yeniden dene (bir düzey)
          const pg = this._pgp ? null : (pgpState.user[name] || pgpState.user[n] || lookupDefault(name) || lookupDefault(n));
          if (pg && upName(pg) !== name) { this._pgp = true; try { return await this.exec(pg); } finally { this._pgp = false; } }
        }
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
  throw new LispError(t('geçersiz renk: {v}', { v }));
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
