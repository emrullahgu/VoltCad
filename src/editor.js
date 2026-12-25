// Etkileşim: gezinme, seçim, yakalama (OSNAP), çizim ve düzenleme komutları
import { translate, rotate, mul, apply, bulgePts, cleanMText, tess, scale as scaleM } from './geometry.js';
import { registry as EXT, pointerFiltered, holdTabs } from './ext-api.js';
import { CAD_SANS } from './fontstack.js';
import { isSecondaryClick, classifyWheel } from './platform.js';
import { reverseEntity, donut, entityInfo } from './modify2.js';
import { overkillIds, purgeInfo } from './modify.js';
import { currentProps, colorProps } from './props/common.js'; // Ü3.6
import { ensureSymbolBlock, SYMBOLS, SYMBOL_LAYERS, DYNAMIC_SYMBOLS, ensureDynamicSymbol } from './symbols.js';
import { CONSTRAINT_GLYPH, glyphAnchor } from './constraints.js';
import { transformEntity } from './document.js';
import { freshIdentity } from './dxfident.js';
import { findBoundary } from './boundary.js';
import * as GT from './griptool.js'; // Ü3.3: tutamaçlar ve sıcak tutamaç kipleri
import { isNativeML, stretchMLeader } from './mleader.js'; // d3b/annot
import * as i18n from './i18n.js';
import { t, tn, tOut, parseNum } from './i18n.js';
import { SYSVARS, formatSysvar } from './sysvars.js';
import { rightClickAction, SHORTCUTMENU_DEFAULT, SHORTCUTMENUDURATION_DEFAULT } from './cmdkeys.js';
import * as S from './snaps.js';
import * as DF from './draftframe.js'; // r6: izometrik kip, SNAPANG, SNAPBASE
import * as PS from './pathsnap.js'; // r6: uzak nokta önerisi, yol–nesne kesişimi
import { boxHits, inFill } from './selectgeom.js';
import { pickBox } from './infline.js'; // r6: XLINE / RAY
import * as VPS from './vpsnap.js'; // r6: paftada görünüm penceresinden modele yakalama
import * as TR from './tracking.js'; // Ü1.8: polar / OTRACK / PolarSnap / ızgara yakalaması
import { prompt as askPrompt, promptTool, activeSpec, specOptions } from './prompt.js'; // Ü1.2: yapılandırılmış istem
import { parseAngleOverride, lockPoint, dynFlags, dynShowsLenAng } from './cmdline/dyn.js'; // Ü1.5: açı geçersiz kılma, DYN alan kilidi
import { KW } from './commands/kw.js'; // Ü1.10: komutlar
import { gv as cv } from './cmdvars.js'; // Ü1.10: FILLETRAD, OFFSETDIST, PDMODE…
import * as C1 from './commands/draw.js';
import * as C2 from './commands/modify.js';
import { explodeCommand } from './commands/explode.js';
import * as C3 from './commands/inquiry.js';
import { peditTool } from './commands/pedit.js';
import { lookupDefault, parseCommandWord, hasPrefix, pgpState } from './cmdline/pgp.js'; // Ü1.3: acad.pgp, önekler
import { runTransparent, resumeTransparent, cancelTransparent, isTransparentInput } from './cmdline/transparent.js'; // Ü1.3: şeffaf komut yığını
import * as SO from './selectobj.js'; // Ü3.2: "Nesneleri seçin" motoru
import { inPoly } from './selectgeom.js';
import { drawCursor } from './options/cursor.js'; // Ü5.5: CURSORSIZE, PICKBOX
import { wheelFactor } from './options/sysvars.js'; // Ü5.5: ZOOMFACTOR, ZOOMWHEEL
import * as SEL from './selection.js'; // Ü3.1: AutoCAD seçim modeli (PICKADD, tık-tık pencere, önizleme, döngü, PICKFIRST)
import { zoomTool, parseZoomInput, ZOOM_KEYWORDS } from './cmdline/zoom.js'; // Ü1.3: ZOOM seçenekleri, gerçek zamanlı
export { parseZoomInput, ZOOM_KEYWORDS };

const UNIT_NAMES = { 0: '', 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm', 7: 'km' };
const fmt = (v, d = 3) => (Math.abs(v) >= 1e6 ? v.toExponential(4) : (+v.toFixed(d)).toLocaleString('tr-TR', { maximumFractionDigits: d }));
// İstem değeri: eski +s.replace(',', '.') yalnız tek ayırıcılı sayıyı kabul ediyordu. İki ayırıcılı ya da iç boşluklu
// girdi ('2.000,300', '1,000,000', '1.000,5') sayı sayılmaz (NaN) → Editor.input() onu nokta girişi olarak işler.
const parseVal = (s) => { const v = String(s ?? '').trim(); return /[.,;][^]*[.,;]|\s/.test(v) ? NaN : parseNum(v); };
const deg = (r) => ((r * 180) / Math.PI + 360) % 360;
/** Düz [x, y, …] kırık çizgisinin uzunlukça ortası (spline MID: yaklaşık) */
function midAlong(p) {
  let L = 0;
  for (let i = 2; i < p.length; i += 2) L += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  for (let i = 2, r = L / 2; i < p.length; i += 2) { const d = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); if (d >= r && d > 0) return [p[i - 2] + ((p[i] - p[i - 2]) * r) / d, p[i - 1] + ((p[i + 1] - p[i - 1]) * r) / d]; r -= d; }
  return [p[0], p[1]];
}
/** r6: yazılan koordinattaki sayılar: +5, 1e3 ve 1/2 (AutoCAD kesirli giriş) düz sayıya çevrilir; bozuk sayı (1.2.3) null */
function normCoord(s) {
  if (!/^[@*#+\-\d.,;<e/]+$/i.test(s)) return s;
  let bad = false;
  const out = s.replace(/[^@*#,;<]+/g, (n) => { // ayraçlar arasındaki her parça tek bir sayı olmalı: "10+5", "1e3.5" bozuktur
    const m = n.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(?:\/(\d+\.?\d*|\.\d+))?$/i);
    const v = m ? Number(m[1]) / (m[2] == null ? 1 : Number(m[2])) : NaN;
    if (!Number.isFinite(v)) { bad = true; return n; }
    return m[2] == null && !/[e+]/i.test(m[1]) ? m[1] : v.toFixed(16).replace(/\.?0+$/, '');
  });
  return bad ? null : out;
}
const SHAPE_CACHE = new WeakMap(); // Ü1.7: it.prims → yakalama şekilleri (ilkeller her yeniden kurulumda yenilenir)

export const COMMANDS = {
  L: 'line', LINE: 'line', CIZGI: 'line',
  PL: 'pline', PLINE: 'pline',
  REC: 'rect', RECT: 'rect', RECTANG: 'rect',
  C: 'circle', CIRCLE: 'circle', DAIRE: 'circle',
  T: 'text', TEXT: 'text', DT: 'text', MT: 'text', YAZI: 'text',
  RC: 'cloud', REVCLOUD: 'cloud', BULUT: 'cloud',
  N: 'note', NOT: 'note', NOTE: 'note', LE: 'note', QLEADER: 'note',
  M: 'move', MOVE: 'move', TASI: 'move',
  CO: 'copy', CP: 'copy', COPY: 'copy', KOPYA: 'copy',
  RO: 'rotate', ROTATE: 'rotate', DONDUR: 'rotate',
  E: 'erase', ERASE: 'erase', SIL: 'erase', DEL: 'erase',
  DI: 'dist', DIST: 'dist', OLC: 'dist',
  AA: 'area', AREA: 'area', ALAN: 'area',
  Z: 'zoom', ZOOM: 'zoom', ZE: 'zoomext', // Ü1.1: Z/ZOOM seçenekli istem (AutoCAD); "Z ↵ E ↵" artık Kapsam'dır, ERASE değil
  P: 'pan', PAN: 'pan', KAYDIR: 'pan',
  A: 'arc', ARC: 'arc', YAY: 'arc',
  SC: 'scale', SCALE: 'scale', OLCEKLE: 'scale',
  MI: 'mirror', MIRROR: 'mirror', AYNA: 'mirror',
  O: 'offset', OFFSET: 'offset', OTELE: 'offset',
  TR: 'trim', TRIM: 'trim', KIRP: 'trim',
  EX: 'extend', EXTEND: 'extend', UZAT: 'extend',
  F: 'fillet', FILLET: 'fillet', YUVARLA: 'fillet',
  X: 'explode', EXPLODE: 'explode', PARCALA: 'explode',
  DLI: 'dimlin', DIMLINEAR: 'dimlin', OLCU: 'dimlin', // DIM: akıllı ölçü (src/ext/smartdim.js)
  DAL: 'dimal', DIMALIGNED: 'dimal',
  MA: 'matchprop', MATCHPROP: 'matchprop',
  AR: 'array', ARRAY: 'array', DIZI: 'array',
  H: 'hatch', BH: 'hatch', HATCH: 'hatch', TARA: 'hatch',
  AN: 'areapick', ALANIC: 'areapick',
  B: 'block', BLOCK: 'block', BLOK: 'block',
  I: 'insert', INSERT: 'insert', EKLE: 'insert',
  PLOT: 'plot', PRINT: 'plot', YAZDIR: 'plot',
  PANO: 'panel', PANEL: 'panel', TEKHAT: 'panel', METRAJ: 'boq', BOQ: 'boq', KESIF: 'boq', DEVRE: 'circuit', LINYE: 'circuit', DEVREATA: 'circuit', RAPOR: 'elreport', HESAPRAPORU: 'elreport', ANTET: 'titleblock', TITLEBLOCK: 'titleblock',
  IMAGE: 'image', IMAGEATTACH: 'image', RESIM: 'image', ALTLIK: 'image',
  AYD: 'light', AYDINLATMA: 'light', LUX: 'light',
  DR: 'draworder', DRAWORDER: 'draworder',
  S: 'stretch', STRETCH: 'stretch', ESNET: 'stretch',
  EL: 'ellipse', ELLIPSE: 'ellipse', ELIPS: 'ellipse',
  AP: 'arraypolar', ARRAYPOLAR: 'arraypolar', DAIRESELDIZI: 'arraypolar',
  GH: 'gc:HOR', GCHORIZONTAL: 'gc:HOR', GV: 'gc:VER', GCVERTICAL: 'gc:VER', GPA: 'gc:PAR', GCPARALLEL: 'gc:PAR', GPE: 'gc:PERP', GCPERPENDICULAR: 'gc:PERP',
  GE: 'gc:EQ', GCEQUAL: 'gc:EQ', GCO: 'gc:COIN', GCCOINCIDENT: 'gc:COIN', GF: 'gc:FIX', GCFIX: 'gc:FIX', GCON: 'gc:CONC', GCCONCENTRIC: 'gc:CONC',
  DCLEN: 'gc:LEN', DCLINEAR: 'gc:LEN', DCRAD: 'gc:RAD', DCRADIUS: 'gc:RAD', DELCON: 'delcon', CSHOW: 'cshow', CONSTRAINTBAR: 'cshow',
  DYNBLOCK: 'dynblock', BVSTATE: 'dynblock', DINAMIKBLOK: 'dynblock',
  '3D': 'view3d', '3B': 'view3d', ORBIT: 'view3d', '3DORBIT': 'view3d', VIEW3D: 'view3d',
  MV: 'mview', MVIEW: 'mview', PENCERE: 'mview', VPS: 'vpscale', VPSCALE: 'vpscale',
  LAYOUTNEW: 'layoutnew', PAFTA: 'layoutnew', YENIPAFTA: 'layoutnew',
  UCS: 'ucs', KKS: 'ucs',
  LENGTHEN: 'lengthen', LEN: 'lengthen', UZAT2: 'lengthen', ALIGN: 'align', AL: 'align', HIZALA: 'align', DIVIDE: 'divide', DIV: 'divide', BOL: 'divide', MEASURE: 'measure', ME: 'measure', OLCUBOL: 'measure',
  REVERSE: 'reverse', TERSCEVIR: 'reverse', PEDIT: 'pedit', PE: 'pedit', ID: 'idpoint', LIST: 'list', LI: 'list', LS: 'list', XLINE: 'xline', XL: 'xline', RAY: 'ray', DONUT: 'donut', DO: 'donut', // QSELECT, LAYMRG: Ü3.6 (src/ext/qselect.js, laytools.js)
  DAR: 'dimarc', DIMARC: 'dimarc', DOR: 'dimord', DIMORDINATE: 'dimord',
  SPL: 'spline', SPLINE: 'spline', EGRI: 'spline',
  POL: 'polygon', POLYGON: 'polygon', COKGEN: 'polygon',
  CHA: 'chamfer', CHAMFER: 'chamfer', PAH: 'chamfer',
  DRA: 'dimrad', DIMRADIUS: 'dimrad', DDI: 'dimdia', DIMDIAMETER: 'dimdia', DAN: 'dimang', DIMANGULAR: 'dimang',
  D: 'dimstyle', DIMSTYLE: 'dimstyle', OLCUSTILI: 'dimstyle',
  TB: 'table', TABLE: 'table', TABLO: 'table',
  XA: 'xattach', XATTACH: 'xattach', // XREF / XR: dış referans paleti (src/ext/xref.js)
  ALIASEDIT: 'aliasedit', PGP: 'aliasedit',
  BR: 'break', BREAK: 'break', KOPAR: 'break',
  PO: 'point', POINT: 'point', NOKTA: 'point',
  J: 'join', JOIN: 'join', BIRLESTIR: 'join',
  OVERKILL: 'overkill', OK: 'overkill', TEMIZLE: 'overkill',
  PU: 'purge', PURGE: 'purge', ARINDIR: 'purge',
  U: 'undo', UNDO: 'undo', REDO: 'redo',
  ESC: 'cancel',
};

// switch (Editor.run) içinde doğrudan işlenen iç komut adları
const newerCommand = (name, up) => name === 'text' ? (up === 'DT' || up === 'TEXT' || up === 'YAZI' ? 'dtext' : 'mtextnew')
  : name === 'block' ? 'blockdlg' : name === 'insert' ? 'insertdlg' : null;
const BUILTIN_RUN = new Set(['undo', 'redo', 'zoomext', 'erase', 'explode', 'insert', 'plot', 'panel', 'boq', 'circuit', 'elreport', 'titleblock', 'image', 'dimstyle', 'cshow', 'dynblock', 'view3d', 'layoutnew', 'table', 'xattach', 'aliasedit', 'reverse', 'list', 'overkill', 'purge', 'draworder']);

/** İç komut adı tanınıyor mu (yerleşik, araç, eklenti eylemi/aracı, kısıtlama, sembol) */
export function isKnownCommand(name) {
  if (typeof name !== 'string' || !name) return false;
  return BUILTIN_RUN.has(name) || name.startsWith('gc:') || name.startsWith('symbol:') || !!TOOLS[name] || !!EXT.tools[name] || !!EXT.actions[name];
}

/**
 * Yazılan komutu iç ada çevirir (Ü1.1: büyük/küçük harf duyarsız). Sıra: takma ad tablosu (COMMANDS), eklenti takma
 * adları, iç adın kendisi, iç adın küçük harflisi ("PAN", "Line" → pan, line). Tanınmazsa yazılanı döndürür
 * (LISP komutu ya da sistem değişkeni olabilir). "symbol:AD" gibi değerli adların değer kısmı korunur.
 */
export function resolveCommand(cmdRaw, up = String(cmdRaw).trim().toUpperCase(), depth = 0) {
  let raw = String(cmdRaw).trim();
  if (hasPrefix(raw)) { raw = parseCommandWord(raw).word; up = raw.toUpperCase(); } // Ü1.3: _LINE, .LINE, 'Z, ._-LAYER
  const hit = COMMANDS[up] || EXT.commands[up];
  if (hit) return hit;
  if (isKnownCommand(raw)) return raw;
  const i = raw.indexOf(':');
  const low = i > 0 ? raw.slice(0, i).toLowerCase() + raw.slice(i) : raw.toLowerCase();
  if (isKnownCommand(low)) return low;
  const pg = depth < 2 ? lookupDefault(up) : null; // Ü1.3: varsayılan acad.pgp takma adı (PR → PROPERTIES)
  return pg ? resolveCommand(pg, pg, depth + 1) : raw;
}

let _nid = 1e9;
export const newId = () => ++_nid;

export class Editor {
  constructor(app) {
    this.app = app;
    this.r = app.renderer;
    this.canvas = this.r.canvas;
    this.tool = null;
    this.osnap = true;
    this.ortho = false;
    // Ü1.8: F9 yakalama (SNAPMODE) ızgara görüntüsünden (F7, GRIDMODE) ayrıdır; AutoCAD varsayılanları
    this.snapMode = false;    // SNAPMODE (F9)
    this.snapType = 0;        // SNAPTYPE: 0 ızgara (dikdörtgen), 1 PolarSnap
    this.snapUnit = [10, 10]; // SNAPUNIT
    this.snapStyl = 0; this.isoPair = 0; this.snapAng = 0; this.snapBase = [0, 0]; // r6: src/draftframe.js
    this.ucsOf = new WeakMap(); // r6: her alanın (model, her pafta) kendi UCS'si
    this.r.gridFrame = () => DF.gridFrameOf(this);
    this.polarInc = 90;       // POLARANG
    this.polarAdd = [];       // POLARADDANG (derece)
    this.polarMode = 0;       // POLARMODE bitleri (tracking.js POLARMODE_BITS)
    this.polarDist = 0;       // POLARDIST (0 → SNAPUNIT X)
    this.shiftHeld = false;   // Shift basılı: geçici Ortho / Shift ile iz edinimi
    this.alignHit = null;     // son hizalama çözümü (tracking.resolveAlignment)
    this.cursor = [0, 0];
    this.cursorScreen = null;
    this.snap = null;
    this.aperture = 10;       // Ü1.7: APERTURE — yakalama açıklığı (piksel)
    this.autosnapBits = 39;   // Ü1.7: AUTOSNAP 1 işaret + 2 ipucu + 4 mıknatıs + 32 izleme ipucu
    this.apbox = false;       // Ü1.7: APBOX — açıklık kutusunu göster
    this.snapCands = [];      // Ü1.7: son yakalama adayları (Tab döngüsü)
    this.snapCycle = null;    // Ü1.7: {key:{k,x,y}, n, at:[sx,sy]} — Tab ile seçilen aday (anahtarı) ve listedeki yeri
    this.currentLayer = '0';
    this.currentColor = 256;
    this.lastCommand = null;
    this.measure = null; // son ölçüm çizimi
    this.pendingCommand = null;
    this.drag = null;
    this.pointers = new Map();
    this.selWin = null;      // Ü3.1: tık-tık seçim penceresi (src/selection.js)
    this.hoverCands = null; this.hoverCycle = null; // Ü3.1: imleç altındaki adaylar, Shift+Boşluk döngüsü
    this.ss = null;          // Ü3.2: "Nesneleri seçin" oturumu (src/selectobj.js)
    this.prevSel = null;     // Ü3.2: önceki seçim kümesi {doc, ids}
    this.pickWindow = null;  // Ü3.1: son kesişen pencere (ESNET ön seçimi)
    this.pickExpand = null;  // (ids) => ids | null — grup seçimi (eklenti; toplu: pencere seçimi tek çağrı)
    this.onGripHover = null; // (grip | null, sx, sy) — çok işlevli tutamaç menüsü (eklenti)
    this.r.overlay = (ctx, r) => this.drawOverlay(ctx, r);
    this.bind();
  }

  get sel() { return this.r.selection; }
  /** Nokta isteyen araç: araç nesne seçtiriyorsa (inputKind 'selection') null — tıklamalar seçim motoruna gider (Ü3.2) */
  get ptTool() { return this.tool && !SO.isSelecting(this) ? this.tool : null; }
  /** r6: araç tek nesne seçtiriyor ("Nesne seçin"; inputKind 'pick' ya da tool.picking) — AutoCAD gibi seçim kutusu: yakalama ve izleme yok */
  get picking() {
    const tl = this.ptTool;
    if (!tl || this.snapOverride) return false;
    return tl.picking != null ? !!(typeof tl.picking === 'function' ? tl.picking() : tl.picking) : activeSpec(tl)?.inputKind === 'pick';
  }
  /** r6: fareyle verilen nokta; araç aynı noktada nesne ararsa (hitTest) yakalanan nokta değil tıklanan yer kullanılır */
  toolClick(e) {
    const p = this.point();
    this._pick = this.snap && this.cursorScreen ? { p: [p[0], p[1]], raw: this.r.toWorld(...this.cursorScreen) } : null;
    if (this.ptTool?.onPoint && !this.picking) this.setLastPoint(p);
    try { return this.tool?.onPoint?.(p, e); } finally { this._pick = null; }
  }
  /** r6: LASTPOINT — son verilen nokta (dünya); tabanı olmayan istemde @ buna göredir (AutoCAD: ID, sonra @10,0) */
  setLastPoint(p) { this.lastPoint = [p[0], p[1], p[2] || 0]; }
  onToolPrompt(tool, spec) { SO.onPrompt(this, tool, spec); }
  /** Etkin doküman: modelde model, paftada kâğıt alanı */
  get doc() { return this.app.inLayout && this.r.layout?.paperDoc ? this.r.layout.paperDoc : this.app.doc; }
  unitName() { return UNIT_NAMES[this.doc.units] ?? ''; }
  tol(px = 7) { return px / this.r.view.s; }

  // ---------------- Olaylar ----------------
  bind() {
    const c = this.canvas;
    let lastWheel = null; // izleme yüzeyi hareketi sürerken yakınlaştır/kaydır türü korunur (src/platform.js classifyWheel)
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const now = performance.now();
      const w = classifyWheel(e, { prev: lastWheel, now });
      if (!lastWheel || now - lastWheel.t > 600) this.pushView(); // Ü1.3: tekerlek dizisi ZOOM Önceki yığınına
      lastWheel = { kind: w.kind, t: now };
      if (w.kind === 'pan') this.r.panBy(w.dx, w.dy); // macOS iki parmak kaydırma
      else this.r.zoomAt(e.clientX - rect.left, e.clientY - rect.top, wheelFactor(w.f, w.pinch)); // tekerlek / kıstırma (Ctrl+tekerlek)
    }, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    const pf = (type, fn) => (e) => { if (!pointerFiltered(type, e, this)) fn(e); }; // işaretçi süzgeci (registerPointerFilter; src/ext/touchgest.js)
    c.addEventListener('pointerdown', pf('down', (e) => this.onDown(e)));
    c.addEventListener('pointermove', pf('move', (e) => this.onMove(e)));
    c.addEventListener('pointerup', pf('up', (e) => this.onUp(e)));
    c.addEventListener('pointercancel', pf('cancel', (e) => { this.pointers.delete(e.pointerId); this.drag = null; }));
    c.addEventListener('pointerleave', () => { this.cursorScreen = null; this.r.hover = null; this.hoverCycle = null; this.r.request(); });
    c.addEventListener('dblclick', (e) => this.onDblClick(e));
    let lastMid = 0;
    c.addEventListener('auxclick', (e) => { if (e.button === 1) { const t = performance.now(); if (t - lastMid < 400 && !this.app.mouseAction?.('middle2', e)) { this.pushView(); this.r.zoomExtents(); } lastMid = t; } });
  }

  local(e) { const rect = this.canvas.getBoundingClientRect(); return [e.clientX - rect.left, e.clientY - rect.top]; }

  onDown(e) {
    this.canvas.setPointerCapture?.(e.pointerId);
    const [sx, sy] = this.local(e);
    this.pointers.set(e.pointerId, [sx, sy]);
    if (this.pointers.size === 2) { // iki parmak: yakınlaştır / kaydır
      const [a, b] = [...this.pointers.values()];
      this.drag = { kind: 'pinch', d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
      return;
    }
    if (e.button === 0 && this.tool?.realtime === 'zoom') { this.drag = { kind: 'zoomrt', last: [sx, sy] }; e.preventDefault(); return; } // Ü1.3: ZOOM gerçek zamanlı
    if (e.button === 1 && SYSVARS.get('MBUTTONPAN') === 0) { e.preventDefault(); return; } // Ü5.5: orta düğme eylemi CUI'de
    if (e.button === 1 || (e.button === 0 && (this.app.spaceDown || this.tool?.name === 'pan'))) {
      this.drag = { kind: 'pan', last: [sx, sy], pushView: true }; // Ü1.3: ilk gerçek harekette ZOOM Önceki yığınına
      e.preventDefault();
      return;
    }
    if (isSecondaryClick(e)) { this.rightClick(e, null); return; } // sağ tık = Enter (SHORTCUTMENU; macOS: Ctrl+tık da sağ tıktır)
    if (e.button !== 0) return;
    this.shiftHeld = !!e.shiftKey;
    this.updateCursor(sx, sy);
    if (this.ptTool) {
      if (e.pointerType === 'touch') { this.drag = { kind: 'touchtool', start: [sx, sy], moved: false }; return; }
      this.toolClick(e); // e: değiştirici tuşlar (ör. KIRP/UZAT'ta Shift+tık)
      this.pointDone();
      this.refreshCursor();
      this.r.request();
      return;
    }
    if (SEL.pointerDown(this, [sx, sy], e)) { this.r.request(); return; } // Ü3.1: tık-tık pencerenin ikinci köşesi
    // seçim modu: tutamaç?
    const g = this.gripAt(sx, sy, e.pointerType === 'touch');
    if (g) { this.drag = { kind: 'grip', grip: g, start: [sx, sy], shift: !!e.shiftKey }; return; }
    this.drag = SEL.beginDrag(this, [sx, sy], e);
  }

  onMove(e) {
    const [sx, sy] = this.local(e);
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, [sx, sy]);
    const d = this.drag;
    if (d?.kind === 'pinch' && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const nd = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      this.r.panBy(m[0] - d.m[0], m[1] - d.m[1]);
      if (d.d > 0) this.r.zoomAt(m[0], m[1], nd / d.d);
      d.d = nd; d.m = m;
      return;
    }
    if (d?.kind === 'pan') {
      if (d.pushView && (sx !== d.last[0] || sy !== d.last[1])) { d.pushView = false; this.pushView(); } // tıklama/çift tık yığını doldurmaz
      this.r.panBy(sx - d.last[0], sy - d.last[1]); d.last = [sx, sy]; return;
    }
    if (d?.kind === 'zoomrt') { this.r.zoomAt(this.r.W / 2, this.r.H / 2, Math.exp((d.last[1] - sy) * 0.01)); d.last = [sx, sy]; return; }
    if (d?.kind === 'select' && d.touch && Math.hypot(sx - d.start[0], sy - d.start[1]) > 6) {
      // dokunmatik: tek parmakla sürükleme = kaydırma
      this.drag = { kind: 'pan', last: [sx, sy] };
      return;
    }
    if (d?.kind === 'touchtool') {
      if (Math.hypot(sx - d.start[0], sy - d.start[1]) > 8) { d.moved = true; this.r.panBy(sx - (d.last?.[0] ?? d.start[0]), sy - (d.last?.[1] ?? d.start[1])); d.last = [sx, sy]; }
      return;
    }
    this.shiftHeld = !!e.shiftKey; // Ü1.8: geçici Ortho / Shift ile iz edinimi
    if (d?.kind === 'grip' && !d.live && Math.hypot(sx - d.start[0], sy - d.start[1]) > SEL.CLICK_PX) { // Ü3.3: sürükleme de sıcak tutamaç aracını kullanır; bırakınca nokta verilir
      d.live = GT.startGrip(this, d.grip) && this.tool;
      this.drag = d.live ? d : null;
    }
    this.updateCursor(sx, sy);
    SEL.pointerMove(this, [sx, sy]);
    if (!this.ptTool && !d) {
      SEL.updateHover(this, [sx, sy]); // Ü3.1: SELECTIONPREVIEW
      const gh = this.sel.size ? this.gripAt(sx, sy) : null;
      if (gh) this.r.hover = null; // tutamaç nesnenin önündedir
      if (gh?.id !== this._gh?.id || gh?.k !== this._gh?.k) { this._gh = gh; this.onGripHover?.(gh, sx, sy); }
    } else if (!d && this.picking) SEL.pickPreview(this, [sx, sy]);
    else if (d?.kind === 'select' && d.box && !d.lasso) SEL.windowPreview(this, [d.w, this.r.toWorld(sx, sy), d.force]);
    else this.r.hover = null;
    this.app.onCursor?.(this.cursor, this.snap);
    this.r.requestOverlay();
  }

  /**
   * Sağ tık (Ü1.1): SHORTCUTMENU'ye göre Enter (boşta son komutu tekrarlar) ya da bağlam menüsü (app.canvasMenu; yoksa Enter).
   * Süreye bağlı kipte (bit 16) karar bırakınca verilir: SHORTCUTMENUDURATION'dan kısa = Enter, uzun = menü.
   */
  rightClick(e, pressMs) {
    if (SO.isSelecting(this) || SO.methodOf(this) || (SEL.windowActive(this) && !this.tool)) { this.enter(); return; } // Ü3.2: seçim isteminde sağ tık = Enter
    const st = { tool: !!this.tool, options: /\[[^\]]+\]/.test(this.tool?.prompt || ''), selection: this.sel.size > 0, pressMs, duration: SYSVARS.get('SHORTCUTMENUDURATION') ?? SHORTCUTMENUDURATION_DEFAULT };
    const act = rightClickAction(SYSVARS.get('SHORTCUTMENU') ?? SHORTCUTMENU_DEFAULT, st);
    if (act === 'defer') { // Ü1.9: süre dolunca menü basılıyken açılır (AutoCAD); bırakınca ayrıca Enter olmaz
      const down = { t: performance.now(), id: e?.pointerId };
      this._rcDown = down;
      if (st.duration > 0) down.timer = setTimeout(() => { if (this._rcDown === down) this.rightClick(e, st.duration); }, st.duration);
      return;
    }
    if (this._rcDown?.timer) clearTimeout(this._rcDown.timer);
    this._rcDown = null;
    if (act === 'menu' && this.app.canvasMenu?.(e, st)) return;
    this.enter();
  }

  onUp(e) {
    if (this._rcDown && isSecondaryClick(e)) { const ms = performance.now() - this._rcDown.t; this.rightClick(e, ms); }
    const [sx, sy] = this.local(e);
    this.pointers.delete(e.pointerId);
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.kind === 'touchtool' && !d.moved) { this.updateCursor(sx, sy); this.toolClick(e); this.pointDone(); }
    if (d.kind === 'grip') {
      if (d.live) { if (this.tool === d.live) { this.updateCursor(sx, sy); this.toolClick(e); this.pointDone(); } }
      else if (d.shift) GT.toggleHot(this, d.grip);
      else { GT.startGrip(this, d.grip); this.refreshCursor(); }
    }
    if (d.kind === 'select') SEL.pointerUp(this, d, [sx, sy], e);
    this.r.request();
  }

  onDblClick(e) {
    if (this.tool) return;
    const [sx, sy] = this.local(e);
    const [wx, wy] = this.r.toWorld(sx, sy);
    const id = this.hitTest(wx, wy, this.tol(8));
    if (id == null) {
      if (this.app.inLayout) { const vp = this.viewportAt(wx, wy); if (vp) this.app.viewportDialog?.(vp); }
      return;
    }
    if (SYSVARS.get('DBLCLKEDIT') === 0 || this.app.dblClickAction?.(id)) return; // Ü5.5: CUI çift tık eylemi
    this.app.editEntity?.(id);
  }

  viewportAt(x, y) {
    const vps = this.r.layout?.viewports || [];
    for (let i = vps.length - 1; i >= 0; i--) { const v = vps[i], c = v.viewportCenter; if (Math.abs(x - c.x) <= v.width / 2 && Math.abs(y - c.y) <= v.height / 2) return v; }
    return null;
  }

  // ---------------- İmleç / yakalama ----------------
  updateCursor(sx, sy) {
    this.cursorScreen = [sx, sy];
    let [x, y] = this.r.toWorld(sx, sy);
    this.snap = null;
    if (this.picking) { // r6: nesne seçme istemi — imleç serbest (yakalama, Ortho, polar, ızgara tıklanan yeri kaydırmaz)
      this.snapCands = []; this.snapCycle = null; this.trackHit = null; this.polarHit = null; this.alignHit = null; this.orthoHit = null;
      this.cursor = [x, y];
      return;
    }
    const raw = [x, y];
    // Ü1.7: Tab döngüsü imleç açıklıktan (APERTURE) uzaklaşınca biter
    const cy = this.snapCycle;
    if (cy && Math.hypot(sx - cy.at[0], sy - cy.at[1]) > (this.aperture || 10)) this.snapCycle = null;
    if ((this.osnap || this.snapOverride) && (this.ptTool || this.drag?.kind === 'grip')) { // snapOverride: tek seferlik geçersiz kılma (eklenti; F3 kapalıyken de)
      const s = this.findSnap(x, y, this.tol(this.aperture || 10)); // Ü1.7: APERTURE (piksel, AutoCAD varsayılanı 10)
      if (s) { this.snap = s; if (this.magnet()) { x = s.x; y = s.y; } } // mıknatıs kapalıysa imleç yerinde kalır, tıklama yine yakalanan noktayı verir
    } else this.snapCands = [];
    // r6: yalnız nesnenin üzerinden önerilen uzak nokta (END, MID, QUA…) Ortho, polar, iz yolu ve ızgaraya yenilir; merkez yenilmez
    let far = this.snap?.far && this.snap.k !== 'center' && this.snap.k !== 'gcen' && !this.snapOverride && !this.snapCycle ? this.snap : null;
    if (far) { this.snap = null; [x, y] = raw; }
    // Ü1.8: F9 ızgara yakalaması (SNAPTYPE 0) — SNAPUNIT adımları, UCS'de; F7 ızgara görüntüsü yakalamaz
    const gridSnapOn = this.snapMode && !this.snapType && !!(this.ptTool || this.drag?.kind === 'grip');
    if (!this.snap && gridSnapOn) [x, y] = this.toW(DF.frameSnap(this, this.toU([x, y])));
    // ---- Ü1.8: izleme — OTRACK iz yolları, polar ışınları ve Ortho birlikte çözülür (iki yolun kesişimi öncelikli)
    this.trackHit = null; this.polarHit = null; this.alignHit = null; this.orthoHit = null;
    const base = this.ptTool?.base?.() ?? (this.drag?.kind === 'grip' ? this.drag.grip.origin : null);
    const ortho = TR.orthoActive(this.ortho, this.shiftHeld && !!base); // Shift: geçici Ortho (AutoCAD)
    const polar = !!this.polar && !ortho;
    const tracking = !!(this.otrack || this.tracks?.some((q) => q.tmp)) && !!this.ptTool; // Ü1.7: TT geçici iz noktası OTRACK kapalıyken de hizalar
    if (tracking) this.acquireTrack();
    if (far && (gridSnapOn || (ortho && base))) far = null;
    const sp = !this.magnet() || this.snap?.far ? null : PS.snapPath(this.snap); // r6: uzantı / paralel yolu
    if (sp) {
      const ap = this.tol(this.aperture || 10), pl = tracking && this.tracks?.length ? TR.trackLines(this.tracks, DF.aidAxes(this)) : [];
      if (base && this.snap.k === 'ext') pl.push(...TR.polarRays(base, ortho ? DF.aidAxes(this).flatMap((a) => [a, a + Math.PI]) : polar ? this.polarAngleList(base) : []));
      const on = this.snapFilter, X = PS.pathHit(raw, ap, pl, [sp]) || ((!on || on('int')) && PS.pathHit(raw, ap, [sp], this.snapShapes(raw[0], raw[1], ap).filter((n) => !n.sh.approx || n.d < ap / 2).map((n) => n.sh)));
      if (X) {
        this.snap = { ...this.snap, x: X.x, y: X.y }; x = X.x; y = X.y;
        if (X.l) this.alignHit = { kind: 'int', object: true, x, y, paths: [X.l], t: [(x - X.l.o[0]) * Math.cos(X.l.a) + (y - X.l.o[1]) * Math.sin(X.l.a)], base: base ? [base[0], base[1]] : null };
      }
    }
    if (!this.snap) {
      const ua = this.ucs?.a || 0;
      // ızgara yakalaması açıkken yollar yalnız tam hizada görünür (imleç ızgaradan koparılmaz)
      const tol = gridSnapOn ? 1e-9 : 8 / this.r.view.s;
      const lines = [];
      if (tracking && this.tracks?.length) {
        const ta = !ortho && (this.polarMode & TR.POLARMODE_BITS.OTRACK_POLAR) ? this.polarAngleList(null) : DF.aidAxes(this);
        lines.push(...TR.trackLines(this.tracks, ta));
      }
      if (ortho && base) {
        // Ortho: tabandan yatay/düşey; iz yolu bu doğruyu keserse kesişime oturur
        const ol = { o: [base[0], base[1]], a: 0, src: 'ortho' };
        if (DF.isIso(this) || this.snapAng) { // r6: izometrik düzlemin / SNAPANG'ın eksenleri
          const o = DF.orthoOn(base, [x, y], DF.aidAxes(this));
          ol.a = o.a; [x, y] = o.p;
        } else {
          const ub = this.toU(base), uc = this.toU([x, y]);
          const horiz = Math.abs(uc[0] - ub[0]) > Math.abs(uc[1] - ub[1]);
          ol.a = ua + (horiz ? 0 : Math.PI / 2);
          if (horiz) uc[1] = ub[1]; else uc[0] = ub[0];
          [x, y] = this.toW(uc);
        }
        this.orthoHit = ol;
        const hit = lines.length ? TR.resolveAlignment([x, y], [ol, ...lines], tol) : null;
        if (hit?.kind === 'int' && hit.paths.includes(ol)) { x = hit.x; y = hit.y; this.alignHit = hit; }
      } else {
        if (polar && base) lines.push(...TR.polarRays(base, this.polarAngleList(base)));
        let hit = lines.length ? TR.resolveAlignment([x, y], lines, tol) : null;
        if (hit?.kind === 'path' && this.osnap && !gridSnapOn && (!this.snapFilter || this.snapFilter('int'))) { // r6: yol nesneyi kesiyor (AutoCAD "Polar: Kesişim")
          const ap = this.tol(this.aperture || 10), X = PS.pathHit([x, y], ap, hit.paths, this.snapShapes(raw[0], raw[1], ap).map((n) => n.sh));
          if (X) { const l = X.l; hit = { x: X.x, y: X.y, kind: 'int', object: true, paths: [l], t: [(X.x - l.o[0]) * Math.cos(l.a) + (X.y - l.o[1]) * Math.sin(l.a)] }; }
        }
        if (hit) {
          far = null;
          x = hit.x; y = hit.y;
          // PolarSnap (F9, SNAPTYPE 1): yol boyunca POLARDIST adımları (0 → SNAPUNIT X)
          if (hit.kind === 'path' && this.snapMode && this.snapType === 1) {
            const step = this.polarDist > 0 ? this.polarDist : this.snapUnit?.[0] || 0;
            [x, y] = TR.pointOnPath(hit.paths[0], hit.t[0], step);
            hit.x = x; hit.y = y; hit.t = [TR.snapDist(hit.t[0], step)];
          }
          this.alignHit = hit;
        }
      }
      const h = this.alignHit;
      if (h) {
        h.base = base ? [base[0], base[1]] : null; // parsePoint: yalnız aynı tabanda geçerli
        const pi = h.paths.findIndex((l) => l.src === 'polar');
        if (pi >= 0) this.polarHit = { base, a: h.paths[pi].a, d: h.t[pi] };
        const tr = h.paths.filter((l) => l.src === 'track');
        if (tr.length) {
          const vert = (l) => Math.abs(Math.sin(l.a - ua)) > 1 - 1e-9, hor = (l) => Math.abs(Math.sin(l.a - ua)) < 1e-9;
          this.trackHit = { bx: tr.find(vert)?.pt || null, by: tr.find(hor)?.pt || null, paths: tr };
        }
      }
    }
    if (far) { this.snap = far; if (this.magnet()) { x = far.x; y = far.y; } }
    // Ü1.5: açı geçersiz kılma (<45) ve DYN kilitli alanları — imleç kilide uyar, yakalama yok sayılır
    const lk = this.inputLock;
    const sameBase = lk && (lk.base == null ? !base : !!base && Math.abs(lk.base[0] - base[0]) < 1e-12 && Math.abs(lk.base[1] - base[1]) < 1e-12);
    if (lk && lk.tool !== this.tool) this.inputLock = null;
    else if (lk && sameBase) {
      [x, y] = lockPoint(lk, base, [x, y], { toU: (v) => this.toU(v), toW: (v) => this.toW(v) });
      this.snap = null; this.polarHit = null; this.trackHit = null; this.alignHit = null;
      if (lk.a != null && base) { // doğrudan mesafe (parsePoint) ışın boyunca ölçülür
        this.alignHit = { kind: 'path', paths: [{ o: [base[0], base[1]], a: lk.a, ray: true, src: 'lock' }], t: [Math.hypot(x - base[0], y - base[1])], x, y, base: [base[0], base[1]] };
      }
    }
    this.cursor = [x, y];
  }

  /** Ü1.5: nokta kabul edildi — tek seferlik kilitler (açı geçersiz kılma, DYN alanları) biter; pointSeq DYN alanlarını sıfırlar */
  pointDone() {
    this.inputLock = null;
    this.pointSeq = (this.pointSeq || 0) + 1;
  }

  /** Ü1.8: nokta kabulünden sonra (fare kıpırdamadan) polar ışınları/hizalamayı yeni tabana göre yeniden çöz */
  refreshCursor() {
    if (!this.cursorScreen) return;
    if (!this.tool) { this.alignHit = null; this.polarHit = null; this.trackHit = null; return; }
    this.updateCursor(...this.cursorScreen);
    this.app.onCursor?.(this.cursor, this.snap);
    this.r.requestOverlay?.();
  }

  /** Ü1.8: iz noktası edinimi — yakalama noktasında 350 ms bekleme (POLARMODE 8: Shift); yeniden bekleme bırakır */
  acquireTrack() {
    if (!this.snap || this.snap.far) { this.clearHoverTimer(); this._hoverSnap = null; return; } // r6: uzak öneri edinilmez
    if (!this.otrack) return; // yalnız TT: yeni edinim yok
    const k = `${this.snap.x},${this.snap.y}`, now = performance.now();
    const byShift = !!(this.polarMode & TR.POLARMODE_BITS.SHIFT_ACQUIRE);
    if (this._hoverSnap?.k !== k) {
      this.clearHoverTimer();
      this._hoverSnap = { k, t: now, done: false, shift: false };
      // fare durduğunda da edinilsin (AutoCAD: kıpırdamadan bekleme yeter) — pointermove gelmese de yeniden denetle
      if (!byShift) this.startHoverTimer(this._hoverSnap);
    }
    const h = this._hoverSnap;
    if (byShift) {
      // POLARMODE 8: Shift'e her basış (kenar) bir kez değiştirir; aynı noktada yeniden basmak bırakır
      const press = this.shiftHeld && !h.shift;
      h.shift = this.shiftHeld;
      if (press) this.tracks = TR.toggleTrack(this.tracks, { k, x: this.snap.x, y: this.snap.y, kind: this.snap.k });
      return;
    }
    if (h.done) return;
    if (h.due || now - h.t > 350) {
      this.tracks = TR.toggleTrack(this.tracks, { k, x: this.snap.x, y: this.snap.y, kind: this.snap.k });
      h.done = true;
      this.clearHoverTimer();
    }
  }

  /** Ü1.8: bekleme zamanlayıcısı — 350 ms sonra aynı yakalama noktasındaysa imleci yeniden çözer (edinim) */
  startHoverTimer(h) {
    const id = setTimeout(() => {
      if (this._hoverTimer !== id) return;
      this._hoverTimer = null;
      if (this._hoverSnap !== h || h.done || !this.tool || !this.cursorScreen) return;
      h.due = true;
      this.updateCursor(...this.cursorScreen);
      this.app.onCursor?.(this.cursor, this.snap);
      this.r.requestOverlay?.();
    }, 350);
    id?.unref?.();
    this._hoverTimer = id;
  }

  clearHoverTimer() {
    if (this._hoverTimer != null) clearTimeout(this._hoverTimer);
    this._hoverTimer = null;
  }

  /** Ü1.8: polar açıları (radyan) — POLARANG katları + POLARADDANG (POLARMODE 4); POLARMODE 1: son parçaya göre */
  polarAngleList(base) {
    let ref = this.ucs?.a || 0;
    if (base && (this.polarMode & TR.POLARMODE_BITS.RELATIVE)) {
      const p = this.tool?.pts, a = p?.at?.(-2), b = p?.at?.(-1);
      if (a && b && Math.abs(b[0] - base[0]) < 1e-12 && Math.abs(b[1] - base[1]) < 1e-12 && Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-12) ref = Math.atan2(b[1] - a[1], b[0] - a[0]);
    }
    const list = TR.polarAngles({ inc: this.polarInc || 90, add: this.polarAdd, useAdd: !!(this.polarMode & TR.POLARMODE_BITS.ADDANG), ref });
    if (!DF.isIso(this)) return list;
    const iso = TR.polarAngles({ inc: 0, add: DF.ISO_DIRS, useAdd: true, ref: (this.ucs?.a || 0) + (this.snapAng || 0) }); // r6: izometrik eksenler de izlenir
    return [...list, ...iso.filter((a) => !list.some((b) => Math.abs(Math.sin((a - b) / 2)) < 1e-9))].sort((a, b) => a - b);
  }

  /** UCS simgesi: orijin görünürse orijinde, değilse sol altta */
  drawUcsIcon(ctx, r) {
    if (this.app.inLayout && !this.ucs) return; // paftada yalnız paftanın kendi UCS'si varsa
    const c = this.ucs, a = c?.a || 0;
    let [sx, sy] = c ? r.toScreen(c.o[0], c.o[1]) : [30, r.H - 70];
    const atOrigin = c && sx > 20 && sy > 20 && sx < r.W - 60 && sy < r.H - 20;
    if (!atOrigin) { sx = 30; sy = r.H - 70; }
    const L = 34, dx = Math.cos(a), dy = -Math.sin(a);
    ctx.save(); ctx.lineWidth = 1.5; ctx.font = '11px system-ui, sans-serif';
    const arrow = (vx, vy, col, lbl) => {
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + vx * L, sy + vy * L); ctx.stroke();
      const ex = sx + vx * L, ey = sy + vy * L; ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex - vx * 7 - vy * 3.5, ey - vy * 7 + vx * 3.5); ctx.lineTo(ex - vx * 7 + vy * 3.5, ey - vy * 7 - vx * 3.5); ctx.closePath(); ctx.fill();
      ctx.fillText(lbl, ex + vx * 6 - 3, ey + vy * 6 + 4);
    };
    arrow(dx, dy, '#e5534b', 'X'); arrow(dy, -dx, '#3fb950', 'Y'); // Y = X'in 90° CCW'si (ekranda y aşağı)
    if (c) { ctx.fillStyle = 'rgba(160,160,160,.9)'; ctx.fillText(atOrigin ? 'UCS' : 'UCS ⤴', sx + 4, sy + 14); }
    else { ctx.strokeStyle = '#8b949e'; ctx.strokeRect(sx - 3, sy - 3, 6, 6); }
    ctx.restore();
  }

  /** UCS: {o:[x,y], a:rad} | null (dünya) */
  toW(u) { const c = this.ucs; if (!c) return [u[0], u[1]]; const ca = Math.cos(c.a), sa = Math.sin(c.a); return [c.o[0] + u[0] * ca - u[1] * sa, c.o[1] + u[0] * sa + u[1] * ca]; }
  toU(w) { const c = this.ucs; if (!c) return [w[0], w[1]]; const dx = w[0] - c.o[0], dy = w[1] - c.o[1], ca = Math.cos(c.a), sa = Math.sin(c.a); return [dx * ca + dy * sa, -dx * sa + dy * ca]; }
  rotU(v) { const c = this.ucs; if (!c) return v; const ca = Math.cos(c.a), sa = Math.sin(c.a); return [v[0] * ca - v[1] * sa, v[0] * sa + v[1] * ca]; }
  setUcs(u) { this.ucs = u && (Math.abs(u.a) > 1e-12 || Math.hypot(u.o[0], u.o[1]) > 1e-12) ? u : null; this.r.ucs = this.ucs; this.ucsOf.set(this.doc, this.ucs); this.r.cacheView = null; this.app.onUcs?.(this.ucs); this.r.requestOverlay?.(); this.r.request(); }

  /** r6: alan değişti (Model ↔ pafta): o alanın kendi UCS'si etkinleşir (AutoCAD) */
  restoreUcs() { this.ucsPrev = null; this.lastPoint = null; this.setUcs(this.ucsOf.get(this.doc) || null); }
  /** r6: dosyaya yazılan UCS her zaman model alanınınkidir (paftadayken de) */
  modelUcs() { return (this.app.inLayout && this.app.doc ? this.ucsOf.get(this.app.doc) : this.ucs) || null; }

  gridStep() { const s = this.r.view.s; let step = Math.pow(10, Math.ceil(Math.log10(25 / s))); if (step * s > 100) step /= 2; return step; }
  /** Tıklanan nokta: mıknatıs kapalıyken (AUTOSNAP 4 biti yok) imleç yerinde kalır ama yakalanan nokta verilir (AutoCAD) */
  point() { return this.snap && !this.magnet() ? [this.snap.x, this.snap.y] : [...this.cursor]; }
  /** Ü1.7: AUTOSNAP bitleri (1 işaret, 2 ipucu, 4 mıknatıs, 32 izleme ipucu; 8/16 polar/OTRACK ayrı tutulur) */
  magnet() { return ((this.autosnapBits ?? 39) & 4) !== 0; }

  snapsOf(it) {
    if (it.snaps) return it.snaps;
    const out = [];
    const e = it.e;
    let lay = null; // r6: noktanın geldiği ilkelin katmanı (blok içinde kapalı/donuk katman yakalanmaz)
    const add = (x, y, k) => out.push(lay == null ? { x, y, k } : { x, y, k, layer: lay });
    if (e.type === 'CIRCLE' || e.type === 'ARC') {
      const cx = e.center.x * (e.extrusionDirection?.z < -0.5 ? -1 : 1), cy = e.center.y;
      add(cx, cy, 'center');
      if (e.type === 'CIRCLE') for (let k = 0; k < 4; k++) add(cx + e.radius * Math.cos((k * Math.PI) / 2), cy + e.radius * Math.sin((k * Math.PI) / 2), 'quad');
    }
    for (const p of S.insPts(e, this.doc.blocks)) { lay = p.layer ?? null; add(p.x, p.y, 'ins'); if (p.nested) out.at(-1).nested = true; } // r6: yaslanmış yazı, aynalı OCS, blok içindeki blok ve yazılar
    lay = null;
    if (e.type === 'POINT') add(e.position.x, e.position.y, 'node');
    if (e.type === 'XLINE' || e.type === 'RAY') { const sh = S.entityShapes(e)?.[0]; if (sh) add(sh.a[0], sh.a[1], sh.inf === 1 ? 'end' : 'mid'); } // r6: yapı çizgisinin kök noktası MID, ışının başlangıcı END (AutoCAD)
    // Ü1.7: ölçü tanım noktaları ve yazı orijini (NOD), kapalı polyline/spline ağırlık merkezi (GCEN)
    if (/DIMENSION$/.test(e.type)) for (const k of ['definitionPoint', 'subDefinitionPoint1', 'subDefinitionPoint2', 'textPoint']) if (e[k]) add(e[k].x, e[k].y, 'node');
    const gc = S.gcenOf(e, it.prims);
    if (gc) add(gc[0], gc[1], 'gcen');
    let budget = 3000;
    for (const p of it.prims) {
      if (p.t !== 'pl' || p.infinite) continue;
      const pts = p.pts, n = pts.length;
      lay = p.layer ?? null;
      if (p.point) { add(pts[0], pts[1], 'node'); continue; } // Ü1.7: nokta nesnesi (blok içindekiler dahil) NOD verir, END değil
      if (p.sn) { // yaylı polyline: gerçek köşeler (END) ve parça ortaları (MID) — geometry.js polySnapPts
        const sn = p.sn;
        for (let i = 0; i + 2 < sn.length && budget > 0; i += 3, budget--) add(sn[i], sn[i + 1], sn[i + 2] ? 'mid' : 'end');
        continue;
      }
      if (p.curve) { // r6: tam daire ve elipsin uç noktası yoktur (AutoCAD); yay ortaları kesin
        const full = p.closed || Math.hypot(pts[0] - pts[n - 2], pts[1] - pts[n - 1]) < 1e-9 * (1 + Math.abs(pts[0]) + Math.abs(pts[1]));
        if (!full || e.type === 'SPLINE' || e.type === 'ARC') { add(pts[0], pts[1], 'end'); add(pts[n - 2], pts[n - 1], 'end'); }
        if (e.type === 'ARC' || e.type === 'ELLIPSE') { const m = S.entityShapes(e)?.[0], c = m && S.arcMid(m); if (c) add(c[0], c[1], 'mid'); }
        else if (e.type === 'SPLINE' && !p.closed) { const c = midAlong(pts); add(c[0], c[1], 'mid'); }
        continue;
      }
      for (let i = 0; i < n && budget > 0; i += 2, budget--) {
        add(pts[i], pts[i + 1], 'end');
        if (i + 3 < n) add((pts[i] + pts[i + 2]) / 2, (pts[i + 1] + pts[i + 3]) / 2, 'mid');
      }
      if (p.closed && n >= 4 && (pts[0] !== pts[n - 2] || pts[1] !== pts[n - 1])) add((pts[0] + pts[n - 2]) / 2, (pts[1] + pts[n - 1]) / 2, 'mid');
    }
    it.snaps = out;
    return out;
  }

  /**
   * Ü1.7: imleç çevresindeki kesin yakalama şekilleri [{sh, d, id, sid, blk}] (yakından uzağa). Blok (INSERT) içi
   * doğru/yay/daire/elips dünya koordinatında kesin (src/snaps.js insertShapes); spline vb. çizim parçalarıyla yaklaşık.
   * Aynı findSnap çağrısında (eklenti dahil) bir kez hesaplanır.
   */
  snapShapes(x, y, tol) {
    const key = `${x},${y},${tol}`;
    if (this._shq?.key === key) return this._shq.out;
    const out = this.docShapes(this.doc, x, y, tol, this.tool?.skipSnapIds);
    if (this.app.inLayout) VPS.addShapes(this, x, y, tol, out); // r6: pencereden görünen model geometrisi
    out.sort((a, b) => a.d - b.d);
    this._shq = { key, out };
    return out;
  }
  /** Bir belgenin (model ya da kâğıt alanı) imleç çevresindeki şekilleri */
  docShapes(doc, x, y, tol, skip = null) {
    const out = [], q = [x, y];
    for (const id of doc.query(x - tol, y - tol, x + tol, y + tol)) {
      const it = doc.items.get(id), b = pickBox(it);
      if (!b || x < b[0] - tol || x > b[2] + tol || y < b[1] - tol || y > b[3] + tol) continue;
      if (!doc.isVisible(it) || skip?.has(id)) continue;
      let shapes = it.prims ? SHAPE_CACHE.get(it.prims) : undefined;
      if (shapes === undefined) { shapes = S.itemShapes(it.e, doc.blocks); if (it.prims) SHAPE_CACHE.set(it.prims, shapes); }
      // şekil yoksa (desteklenmeyen tür, XCLIP, sınırı aşan blok) tessellate edilmiş parçalar — kapalı/donuk katmandakiler hariç
      const list = shapes || S.primSegsNear(it.prims.filter((p) => doc.primVisible(p)), x, y, tol, [], 400).map((sh) => ({ sh }));
      for (const en of list) {
        if (en.layer != null && !doc.primVisible(en)) continue; // blok içi nesnenin katmanı kapalı/donuk: görünmeyen geometri yakalanmaz
        const bb = S.shapeBox(en.sh);
        if (x < bb[0] - tol || x > bb[2] + tol || y < bb[1] - tol || y > bb[3] + tol) continue;
        const c = S.closestOn(en.sh, q);
        if (c.d <= tol) out.push({ sh: en.sh, d: c.d, id, it, sid: en.sid != null ? `${id}:${en.sid}` : id, blk: en.sid != null });
      }
      if (out.length > 300) break;
    }
    return out;
  }
  /** Bir belgenin imleç çevresindeki nokta yakalamaları (END, MID, INS, NOD…): cands'e eklenir */
  docPoints(doc, x, y, tol, cands, skip = null) {
    const on = this.snapFilter, rot = !!this.ucs?.a; // UCS dönükse çeyrekler UCS'ye göre shapePointCands'ten gelir
    for (const id of doc.query(x - tol, y - tol, x + tol, y + tol)) {
      const it = doc.items.get(id), b = pickBox(it);
      if (!b || x < b[0] - tol || x > b[2] + tol || y < b[1] - tol || y > b[3] + tol) continue;
      if (!doc.isVisible(it) || skip?.has(id)) continue;
      let over = null; // r6: INS nesnenin üzerindeyken uzaktan da önerilir (AutoCAD: yazıya ya da bloğa dokunmak yeter)
      for (const s of this.snapsOf(it)) {
        if ((on && !on(s.k)) || (rot && s.k === 'quad') || (s.layer != null && !doc.primVisible(s))) continue;
        const d = Math.hypot(s.x - x, s.y - y) * (s.k === 'mid' ? 1.15 : 1);
        if (d < tol) cands.push({ x: s.x, y: s.y, k: s.k, d });
        else if (s.k === 'ins' && !s.nested && (over ??= this.primsHit(doc, it, x, y, tol) <= tol)) cands.push({ x: s.x, y: s.y, k: 'ins', d: S.farD(tol, d), far: true });
      }
    }
  }

  findSnap(x, y, tol) {
    let best = null, bd = tol;
    const skip = this.tool?.skipSnapIds;
    const on = this.snapFilter; // (tür) => boolean — etkin yakalama türleri (eklenti: OSNAP ayarları / geçersiz kılma)
    const ok = (k) => !on || on(k);
    const cands = []; // Ü1.7: tüm adaylar (Tab döngüsü)
    this._shq = null;
    this.docPoints(this.doc, x, y, tol, cands, skip);
    if (this.app.inLayout) VPS.addPoints(this, x, y, tol, cands); // r6: pencereden görünen model noktaları
    // Ü1.7: kesin kesişim (doğru/yay/daire/elips; spline parçalarla), imleç eğri üzerindeyken merkez, çeyrek, blok içi
    // yay ortası, geometrik merkez — hepsi blok içi geometride de (src/snaps.js)
    if (ok('int') || ok('center') || ok('quad') || ok('mid') || ok('gcen')) {
      const shp = this.snapShapes(x, y, tol), q = [x, y];
      if (ok('int')) for (const c of S.intersectionCands(shp, q, tol)) cands.push(c);
      for (const c of S.shapePointCands(shp, q, tol, ok, this.ucs?.a || 0)) cands.push(c);
      if (ok('gcen')) {
        const seen = new Set();
        for (const n of shp) {
          if (n.blk || seen.has(n.id)) continue;
          seen.add(n.id);
          const g = n.it && this.snapsOf(n.it).find((v) => v.k === 'gcen'), s = g && (n.toP ? n.toP(g) : g);
          if (s) { const dc = Math.hypot(s.x - x, s.y - y); if (!n.vis || n.vis([s.x, s.y])) cands.push(dc < tol ? { x: s.x, y: s.y, k: 'gcen', d: dc } : { x: s.x, y: s.y, k: 'gcen', d: S.farD(tol, dc), far: true }); } // kenardayken: gerçek nokta adaylarının gerisinde
        }
      }
    }
    if (ok('end') || ok('mid') || ok('quad')) for (const c of PS.farPoints(this.snapShapes(x, y, tol), [x, y], tol, ok, this.ucs?.a || 0)) cands.push(c); // r6
    // çizilmekte olan şeklin kendi noktaları
    for (const p of this.tool?.pts || []) { const d = Math.hypot(p[0] - x, p[1] - y); if (d < tol && ok('end')) cands.push({ x: p[0], y: p[1], k: 'end', d }); }
    for (const c of cands) if (c.d < bd) { bd = c.d; best = c; }
    if (this.snapExtra) best = this.snapExtra(x, y, tol, best, bd, cands); // ek türler: PER, TAN, NEA, APP, EXT, PAR (eklenti; adaylarını cands'e ekler)
    // Ü1.7: Tab ile adaylar arasında dolaşma (AutoCAD): sıra uzaklığa göre, aynı yerdekiler bir kez
    this.snapCands = S.snapCycleList(cands, tol * 1e-6);
    const cy = this.snapCycle;
    if (cy?.key && this.snapCands.length > 1) { // Tab ile seçilen aday, fare açıklık içinde oynadıkça da korunur
      const i = S.snapKeyIndex(this.snapCands, cy.key, tol * 1e-6);
      if (i >= 0) { cy.n = i; best = this.snapCands[i]; } else this.snapCycle = null;
    }
    return best;
  }

  /** Ü1.7: Tab — sonraki (dir = −1: önceki) yakalama adayına geçer; aday birden azsa false */
  cycleSnap(dir = 1) {
    const n = this.snapCands?.length || 0;
    if (n < 2 || !this.cursorScreen) return false;
    const cy = this.snapCycle || { n: 0, key: null, at: [...this.cursorScreen] };
    const cur = Math.max(0, S.snapKeyIndex(this.snapCands, cy.key ?? S.snapKey(this.snap), this.tol(this.aperture || 10) * 1e-6));
    cy.n = (((cur + dir) % n) + n) % n;
    cy.key = S.snapKey(this.snapCands[cy.n]);
    this.snapCycle = cy;
    this.updateCursor(...this.cursorScreen);
    this.app.onCursor?.(this.cursor, this.snap);
    this.r.requestOverlay?.();
    return true;
  }

  // ---------------- Seçim ----------------
  hitTest(x, y, tol, filter = null) { return this.hitCandidates(x, y, tol, filter)[0]?.id ?? null; }

  /** Nesnenin görünen ilkellerinin (x, y)'ye uzaklığı; yazının ve dolgunun içi isabettir */
  primsHit(doc, it, x, y, tol) {
    let bd = Infinity;
    for (const p of it.prims) {
      if (!doc.primVisible(p)) continue;
      let d = Infinity;
      if (p.t === 'pl') d = distToPolyline(x, y, p.pts, p.closed);
      else if (p.t === 'text') d = textHit(p, x, y) ? tol * 0.5 : Infinity;
      else if (p.t === 'img') { const { o, u, v, W, H } = p; const det = u[0] * v[1] - u[1] * v[0]; if (det) { const dx = x - o[0], dy = y - o[1]; const i = (dx * v[1] - dy * v[0]) / det, j = (u[0] * dy - u[1] * dx) / det; if (i >= 0 && i <= W && j >= 0 && j <= H) d = tol * 0.95; } }
      else if (p.t === 'fill') {
        for (const r of p.rings) d = Math.min(d, distToPolyline(x, y, r, true));
        if (d > tol && inFill(x, y, p.rings)) d = tol * 0.9; // r6: adaların içi boştur
      }
      if (d < bd) bd = d;
    }
    return bd;
  }

  /** Tolerans içindeki tüm nesneler (yakından uzağa) — seçim döngüsü için */
  hitCandidates(x, y, tol, filter = null, locked = false) {
    const all = [], pk = this._pick;
    if (pk && pk.p[0] === x && pk.p[1] === y) [x, y] = pk.raw; // r6: yakalanan nokta değil tıklanan yer
    for (const id of this.doc.query(x - tol, y - tol, x + tol, y + tol)) {
      const it = this.doc.items.get(id);
      if (filter && !filter(it)) continue;
      const b = pickBox(it);
      if (!b || x < b[0] - tol || x > b[2] + tol || y < b[1] - tol || y > b[3] + tol) continue;
      if (!this.doc.isVisible(it) || !!this.doc.isLocked(it) !== locked) continue;
      const bd = this.primsHit(this.doc, it, x, y, tol);
      if (bd <= tol) all.push({ id, d: bd });
    }
    return all.sort((a, b) => a.d - b.d);
  }

  boxSelect([x0, y0, x1, y1], crossing, locked = false) {
    const out = [];
    for (const id of this.doc.query(x0, y0, x1, y1)) {
      const it = this.doc.items.get(id);
      const b = pickBox(it);
      if (!b || !this.doc.isVisible(it) || !!this.doc.isLocked(it) !== locked) continue;
      if (boxHits(this.doc, it, [x0, y0, x1, y1], crossing)) out.push(id);
    }
    return out;
  }

  selectionChanged() {
    SEL.prunePickWindow(this);
    GT.prune(this);
    this.app.onSelection?.();
    this.r.request();
  }

  selectAll() {
    if (this.ptTool || SO.methodOf(this)) return; // komutun nokta/seçenek isteminde seçim yapılmaz (Ü3.1)
    SEL.dropWindow(this);
    const ids = [];
    for (const [id, it] of this.doc.items) if (this.doc.isVisible(it) && !this.doc.isLocked(it)) ids.push(id);
    SO.applyIds(this, ids);
  }

  // ---------------- Tutamaçlar (grip): src/grips.js, src/griptool.js (Ü3.3) ----------------
  gripsOf(id) { return GT.gripsOf(this, id); }
  allGrips() { return GT.allGrips(this); }
  gripAt(sx, sy, touch) { return GT.gripAt(this, sx, sy, touch); }
  applyGrip(g, p) { return GT.applyGrip(this, g, p); }

  // ---------------- Komutlar ----------------
  run(cmdRaw) {
    const pw = parseCommandWord(cmdRaw); // Ü1.3: önekler — _ İngilizce ad, . yerleşik (yeniden tanım atlanır), ' şeffaf
    cmdRaw = pw.word;
    let up = String(cmdRaw).trim().toUpperCase();
    const al = pw.builtin ? null : this.app.aliases?.[up];
    if (al) { up = al.toUpperCase(); cmdRaw = al; }
    else if (!COMMANDS[up] && !EXT.commands[up] && !isKnownCommand(cmdRaw)) { const pg = lookupDefault(up); if (pg) { up = pg; cmdRaw = pg; } } // acad.pgp
    let name = resolveCommand(cmdRaw, up);
    const app = this.app;
    this.cmdFlags = pw; // -KOMUT: komut satırı sürümü (pw.dash)
    if (!this._transRun) SEL.replaceCommand(this); // Ü3.1: yarıda kalan TAŞI/KOPYALA'nın seçimi yeni komuta geçmez
    const undef = !pw.builtin && pgpState.undefined.size ? [...pgpState.undefined].find((u) => u === up || resolveCommand(u) === name) : null;
    if (undef) { // UNDEFINE: takma ad (L) da gizlenen komuta (LINE) gider → yeniden tanımlayan c:LINE çalışır
      this.cancel(true);
      if (app.lispCommand?.(undef)) { this.lastCommand = undef; return; }
      app.message(t('Bilinmeyen komut: "{cmd}"', { cmd: up }), true); return;
    }
    // T/MT → MTEXT, DT/TEXT → DTEXT, B → blok penceresi, I → ekle penceresi; -B / -I eski (penceresiz) akışta kalır
    if (!pw.dash) { const nw = newerCommand(name, up); if (nw && (EXT.tools[nw] || EXT.actions[nw])) name = nw; }
    this.cancel(true);
    if (name === 'cancel') { this.cancel(); return; } // ESC takma adı: temiz durum; son komut değişmez
    if (app.inLayout && ['panel', 'light', 'xattach', 'image', 'hatch', 'areapick'].includes(name)) {
      app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true);
      return;
    }
    if (!app.inLayout && ['mview', 'vpscale'].includes(name)) { app.message(t('Görünüm penceresi komutları pafta sekmesinde çalışır'), true); return; }
    const needsSel = ['move', 'copy', 'rotate', 'erase', 'scale', 'mirror', 'explode', 'array', 'block', 'join', 'arraypolar', 'align', 'reverse', 'list', 'stretch'];
    const wantsSel = needsSel.includes(name) || EXT.needsSel.has(name);
    SEL.preparePickset(this, name, wantsSel, this._selDone); // Ü3.1: PICKFIRST
    const pre = name === 'stretch' ? SEL.stretchPickset(this) : null; // ESNET: kesişen pencereler ve ön seçim (Ü3.1, Ü3.2)
    if (name === 'stretch' && !pre) SEL.clearSelection(this);
    if (wantsSel && this.sel.size === 0) {
      this.pendingCommand = name;
      if (name === 'stretch') app.message(t('Esnetilecek nesneleri kesişen pencere (sağdan sola) ya da kesişen çokgenle seçin.'));
      SO.begin(this); // Ü3.2
      return;
    }
    // bilinmeyen ad son komutu bozmaz (boşta Enter/Boşluk onu tekrarlar). U/Ctrl+Z 'U' olarak saklanır: tekrarı tek adım
    // geri alır, UNDO seçenek istemini açmaz (AutoCAD: U'dan sonra Enter = U)
    if (wantsSel && !this._selDone && !this._transRun) SO.sayPreselected(this); // Ü3.2: ön seçim — "n bulundu"
    SEL.beginCommand(this, name, wantsSel); // Ü3.1: komut bitince seçim bırakılır (finishTool)
    if (isKnownCommand(name)) this.lastCommand = name === 'undo' && up !== 'UNDO' ? 'U' : name;
    switch (name) {
      case 'undo': { if (up === 'UNDO' && EXT.actions.undoopts) { EXT.actions.undoopts(this, app); return; } // UNDO: seçenekli istem (src/ext/undo.js); U, Ctrl+Z: tek adım
        const l = this.doc.undo(); app.message(l ? t('Geri alındı: {l}', { l }) : t('Geri alınacak işlem yok')); this.sel.clear(); this.selectionChanged(); return; }
      case 'redo': { const l = this.doc.redo(); app.message(l ? t('Yinelendi: {l}', { l }) : t('Yinelenecek işlem yok')); return; }
      case 'zoomext': this.pushView(); this.r.zoomExtents(); return;
      case 'erase': {
        const ids = [...this.sel];
        this.doc.deleteIds(t('{length} nesne silindi', { length: ids.length }), ids);
        this.sel.clear(); this.selectionChanged();
        app.message(t('{length} nesne silindi', { length: ids.length }));
        return;
      }
      case 'explode': {
        const ids = [...this.sel];
        SEL.endCommand(this);
        explodeCommand(this, ids); // Ü3.4: src/commands/explode.js
        return;
      }
      case 'insert': app.showBlocks?.(); return;
      case 'plot': app.plotDialog?.(); return;
      case 'panel': app.panelDialog?.(); return;
      case 'boq': app.boqDialog?.(); return;
      case 'circuit': app.circuitAssign?.(); return;
      case 'elreport': app.reportDialog?.(); return;
      case 'titleblock': app.insertTitleBlock?.(); return;
      case 'image': app.imageDialog?.(); return;
      case 'dimstyle': app.dimStyleDialog?.(); return;
      case 'cshow': app.showConstraints = !(app.showConstraints ?? true); this.r.requestOverlay(); app.message((app.showConstraints ? t('Kısıtlama simgeleri açık') : t('Kısıtlama simgeleri kapalı'))); return;
      case 'dynblock': app.dynBlockDialog?.(); return;
      case 'view3d': app.toggle3D?.(); return;
      case 'layoutnew': app.layoutNew?.(); return;
      case 'table': app.tableDialog?.(); return;
      case 'xattach': app.xattach?.(); return;
      case 'aliasedit': app.aliasDialog?.(); return;
      case 'reverse': {
        const ch = [];
        for (const id of this.sel) { const e = this.doc.items.get(id)?.e; const r = e && reverseEntity(e); if (r) ch.push({ id, before: structuredClone(e), after: r }); }
        SEL.endCommand(this);
        if (!ch.length) { app.message(t('Ters çevrilebilir nesne yok (LINE, POLYLINE, SPLINE)'), true); return; }
        this.doc.commit(t('Ters çevir'), ch); app.message(t('{length} nesnenin yönü ters çevrildi', { length: ch.length })); return;
      }
      case 'list': {
        const lines = [];
        for (const id of [...this.sel].slice(0, 50)) { const e = this.doc.items.get(id)?.e; if (e) lines.push(...entityInfo(e, (v) => fmt(v, 3)), ''); }
        SEL.endCommand(this);
        app.showText?.(t('LIST — nesne bilgisi'), lines.join('\n')) ?? app.message(lines.join(' | '));
        return;
      }
      case 'overkill': {
        if (EXT.actions.overkilldlg) { EXT.actions.overkilldlg(this, app); return; } // seçenekli OVERKILL (src/ext/hygiene.js)
        const ids = this.sel.size ? [...this.sel] : [...this.doc.order];
        const del = overkillIds(this.doc, ids);
        if (!del.length) { app.message(t('Çift veya sıfır uzunluklu nesne bulunamadı')); return; }
        this.doc.deleteIds(t('Overkill: {length} nesne', { length: del.length }), del);
        this.sel.clear(); this.selectionChanged();
        app.message((this.sel.size ? t('{n} çift/sıfır uzunluklu nesne silindi (seçimde)', { n: del.length }) : t('{n} çift/sıfır uzunluklu nesne silindi (tüm çizimde)', { n: del.length })));
        return;
      }
      case 'purge': {
        if (EXT.actions.purgedlg) { EXT.actions.purgedlg(this, app); return; }
        const info = purgeInfo(this.doc, [this.currentLayer]);
        if (!info.layers.length && !info.blocks.length) { app.message(t('Temizlenecek kullanılmayan katman/blok yok')); return; }
        app.confirm?.(t('Kullanılmayanları temizle'), t('{layers} katman, {blocks} blok tanımı silinecek:\n{names}{more}', { layers: info.layers.length, blocks: info.blocks.length, names: [...info.layers, ...info.blocks].slice(0, 30).join(', '), more: info.layers.length + info.blocks.length > 30 ? '…' : '' }), t('Temizle')).then((ok) => {
          if (!ok) return;
          for (const n of info.layers) this.doc.layers.delete(n);
          for (const n of info.blocks) this.doc.blocks.delete(n);
          this.doc.dirty = true; this.doc.emit('change'); app.onLayers?.();
          app.message(t('{layers} katman, {blocks} blok temizlendi', { layers: info.layers.length, blocks: info.blocks.length }));
        });
        return;
      }

      case 'draworder': app.drawOrder?.('back'); return;
      case 'cancel': return;
      default: break;
    }
    if (name.startsWith('gc:')) {
      this.tool = EXT.constraintTool?.(this, name.slice(3)) || constraintTool(this, name.slice(3)); // eklenti: src/ext/constraints2.js
      this.tool.name = name;
      app.prompt(this.tool.prompt); app.onTool?.(name);
      return;
    }
    if (name.startsWith('symbol:')) {
      this.tool = symbolTool(this, name.slice(7));
      this.tool.name = 'symbol';
      app.prompt(this.tool.prompt);
      app.onTool?.('symbol');
      return;
    }
    if (EXT.actions[name]) { holdTabs(EXT.actions[name](this, app)); return; } // Ü5.9: süren komut bitmeden sekme değişmez
    const factory = TOOLS[name] || EXT.tools[name];
    if (!factory) {
      if (app.lispCommand?.(cmdRaw)) { this.lastCommand = cmdRaw; return; }
      // Ü1.6: sistem değişkeni adı doğrudan yazılır (komut ve LISP komutu önceliklidir; AutoCAD gibi)
      if (SYSVARS.has(up)) { this.sysvarPrompt(up); return; }
      app.message(t('Bilinmeyen komut: "{cmd}"', { cmd: up }), true); return;
    }
    this.tool = factory(this);
    this.tool.name = name;
    if (this.tool.autoRun) { this.tool.autoRun(); if (!this.tool) return; } // önceden seçili nesnelerle istemsiz biten komut (JOIN, AREA)
    app.prompt(this.tool.prompt, activeSpec(this.tool));
    app.onTool?.(name);
    this.r.request();
  }

  /** LISP / betik istemi: kind = 'point' | 'string' ; Promise döner (Esc: reddedilir) */
  ask(kind, prompt, base = null, { spaces = false, allowText = false, picking = false } = {}) {
    return new Promise((resolve, reject) => {
      const prev = this.tool;
      const done = (v) => {
        const trans = this.tool?._transparent && this.transStack?.length; // Ü1.3: şeffaf komutun sorusu bitti → dış komut sürer
        this.tool = prev && prev.name !== 'lispask' ? prev : null;
        if (trans && !this.tool) resumeTransparent(this, null, { quiet: true });
        else { this.app.onTool?.(this.tool?.name || null); this.app.prompt(this.tool?.prompt || t('Komut:')); }
        this.r.request(); resolve(v);
      };
      this.tool = {
        name: 'lispask', picking, prompt, pts: base ? [base] : [], spaces: kind === 'string' && !!spaces, // getstring T: Boşluk metne girer
        base: () => base,
        onPoint: kind === 'point' ? (p) => done([p[0], p[1], 0]) : null,
        onValue: (s) => {
          if (kind === 'point') { const p = this.parsePoint(s); if (p) { done([p[0], p[1], p[2] || 0]); return true; } if (allowText) { done(s); return true; } return false; }
          done(s); return true;
        },
        finish: () => done(kind === 'string' ? '' : null),
        cancel: () => { reject(Object.assign(new Error('*İptal*'), { lispCancel: true })); },
        preview: base ? (ctx, r, c) => linePath(ctx, r, [base, c]) : null,
      };
      this.app.prompt(prompt);
      this.app.onTool?.('lispask');
      if (kind === 'string') this.app.focusCommand?.();
    });
  }

  askSelection(prompt) {
    return new Promise((resolve) => {
      this.cancel(true);
      // Ü3.1: her istem yeni küme kurar (önceki istemin seçimi enter()'da bırakılır); komuttan önce yapılmış seçim PICKFIRST 1 ise ilk isteme girer
      if (!SYSVARS.get('PICKFIRST')) SEL.clearSelection(this);
      this.lispSelect = { resolve, prompt }; // prompt: şeffaf komuttan dönünce yeniden gösterilir (Ü1.3)
      SO.begin(this); // Ü3.2
    });
  }

  setPrompt(p) { if (this.tool) this.tool.prompt = p; this.app.prompt(p, activeSpec(this.tool)); }

  /**
   * Ü1.2: yapılandırılmış istem (AutoCAD biçimi) — etkin araç için. Ayrıntı: src/prompt.js, docs/features/prompt-api.md
   * @param {string} text  "Sonraki noktayı belirtin"
   * @param {object} [opts] { title, keywords:[{key:'Close', tr:'Kapat', alias:['C','K']}], default, defaultText, inputKind, onPoint, onValue, onKeyword, onEnter, onText }
   */
  prompt(text, opts = {}) { return this.tool ? askPrompt(this, this.tool, text, opts) : null; }

  /** Etkin istemin seçenekleri (komut satırı/dokunmatik çipler): [{label, short, submit, isDefault}] */
  promptOptions() { return SO.options(this) || specOptions(activeSpec(this.tool)); }

  /** Seçeneğe tıklanınca: evrensel anahtar sözcük (_Close) komut satırına yazılmış gibi işlenir */
  chooseKeyword(submit) { if ((this.tool || SO.currentSpec(this)) && submit) { this.input(submit); this.r.request(); } }

  /** ZOOM Önceki için görünüm geçmişi (en çok 10) — Model ve her pafta ayrı listede (AutoCAD) */
  get viewStack() {
    const k = this.app.inLayout ? 'L' + (this.app.layoutIndex ?? 0) : 'M';
    return ((this.viewStacks ||= {})[k] ||= []);
  }
  pushView() {
    const v = this.r.view;
    if (!v) return;
    const st = this.viewStack;
    const top = st.at(-1);
    if (top && top.cx === v.cx && top.cy === v.cy && top.s === v.s) return; // aynı görünüm iki kez yazılmaz
    st.push({ cx: v.cx, cy: v.cy, s: v.s });
    if (st.length > 10) st.shift();
  }

  /** Seçili nesnelerin birleşik kutusu [x0, y0, x1, y1] | null */
  selectionBox(ids = this.sel) {
    let b = null;
    for (const id of ids) {
      const bb = this.doc.items.get(id)?.bbox;
      if (!bb) continue;
      b = b ? [Math.min(b[0], bb[0]), Math.min(b[1], bb[1]), Math.max(b[2], bb[2]), Math.max(b[3], bb[3])] : [...bb];
    }
    return b;
  }

  finishTool(msg) {
    SO.abort(this); // Ü3.2: araç seçim istemindeyken bitti
    this.tool = null;
    this.tracks = [];
    this.alignHit = null; this.polarHit = null; this.trackHit = null;
    this.clearHoverTimer(); this._hoverSnap = null;
    this.snapCycle = null;
    if (this.transStack?.length && !this._transRun) { resumeTransparent(this, msg); return; } // Ü1.3: dış komut sürer
    this.app.onTool?.(null);
    this.app.prompt(t('Komut:'));
    SEL.endCommand(this); // Ü3.1: seçim kullanan komut bitti
    if (msg) this.app.message(msg);
    this.r.request();
  }

  cancel(silent = false) {
    if (this.transStack?.length && !this._transRun && cancelTransparent(this, silent)) return true; // Ü1.3: Esc yalnız şeffaf komutu
    if (!silent && !SEL.windowActive(this) && !this.drag?.lasso && GT.escape(this)) { this.drag = null; this.inputLock = null; this.r.request(); return true; } // Ü3.3: Esc önce tutamaç kipini bırakır, seçim kalır
    // Ü3.1: boşta açık seçim penceresinde ilk Esc yalnız pencereyi bırakır, seçim kalır (ikinci Esc temizler)
    if (SEL.dropWindow(this, { prompt: !silent }) && !silent && !SEL.isSelecting(this) && !this.tool) { this.r.request(); return true; }
    this.hoverCycle = null;
    if (!this._transRun) this._selCmd = false;
    SO.abort(this);
    if (this.lispSelect && !silent) { const r = this.lispSelect.resolve; this.lispSelect = null; r(null); }
    if (this.tool) { this.tool.cancel?.(); this.tool = null; this.app.onTool?.(null); }
    this.clearHoverTimer(); this._hoverSnap = null;
    this.snapCycle = null;
    this.inputLock = null; // Ü1.5: açı geçersiz kılma / DYN kilitleri
    this.pendingCommand = null;
    this.drag = null;
    if (!silent) {
      if (this.sel.size) { this.sel.clear(); this.selectionChanged(); }
      this.measure = null;
      this.app.prompt(t('Komut:'));
    }
    this.r.request();
  }

  enter() {
    if (SO.enter(this)) { this.r.request(); return; } // Ü3.2: çit/çokgen/çoklu biter ya da aracın seçim istemi tamamlanır
    if (SEL.windowActive(this) && !this.tool) { SEL.dropWindow(this); this.r.request(); return; } // Ü3.1: açık pencerede Enter/sağ tık pencereyi bırakır
    if (this.lispSelect) { const r = this.lispSelect.resolve; this.lispSelect = null; const ids = [...this.sel]; if (this.pickWindow) ids.areas = new Map(this.pickWindow.boxes); SO.savePrevious(this, ids); SO.abort(this); SEL.clearSelection(this); this.app.prompt(t('Komut:')); r(ids); return; }
    if (this.tool) { if (EXT.toolOptions?.[this.tool.name]?.onEnter?.(this, this.tool)) { this.r.request(); return; } if (this.tool.finish) this.tool.finish(); else this.finishTool(); this.r.request(); return; }
    if (this.pendingCommand) { // "Nesneleri seçin:" istemi: Enter seçimi bitirir; seçim boşsa komut biter (AutoCAD)
      const c = this.pendingCommand; this.pendingCommand = null;
      if (this.sel.size) {
        this._selDone = true;
        try { this.run(c); } finally { this._selDone = false; }
        if (this.tool || this.pendingCommand || this.lispSelect) return;
      }
      this.app.prompt(t('Komut:')); // SİL, PATLAT gibi araç açmayan komut: seçim istemi ekranda kalmasın
      return;
    }
    if (this.lastCommand) this.run(this.lastCommand); // Ü1.1: boşta Enter/Boşluk/sağ tık son komutu tekrarlar (U, ERASE, ZOOM dahil)
  }

  /** Ü1.6: komut satırında sistem değişkeni adı → "Yeni değer girin <geçerli>:" istemi (Enter: değişmez) */
  sysvarPrompt(k) {
    const e = SYSVARS.entry(k);
    if (!e) return false;
    const ctx = () => SYSVARS.ctx || { editor: this, app: this.app, doc: this.doc };
    const cur = () => formatSysvar(e, SYSVARS.get(e.name, ctx()));
    this.lastCommand = e.name;
    if (e.readOnly) { this.app.message(t('{name} = {v} (salt okunur)', { name: e.name, v: cur() })); return true; }
    this.tool = {
      name: 'sysvar', sysvar: e.name,
      prompt: t('{name} için yeni değer girin <{v}>:', { name: e.name, v: cur() }),
      onValue: (s) => {
        try { SYSVARS.set(e.name, s, { ctx: ctx(), source: 'setvar' }); this.finishTool(); this.app.message(`${e.name} = ${cur()}`); }
        catch (err) { this.app.message(err.message, true); }
        return true;
      },
      finish: () => this.finishTool(),
    };
    this.app.prompt(this.tool.prompt);
    this.app.onTool?.('sysvar');
    return true;
  }

  /** Komut satırı girdisi: koordinat, sayı ya da komut */
  input(str) {
    str = str.trim();
    if (!str) { this.enter(); return; }
    // Ü1.3: şeffaf komut ('Z, 'CAL, 'LA …): dış komut askıya alınır, şeffaf komut bitince sürer. "Nesneleri seçin:"
    // isteminde (TAŞI/KOPYALA… pendingCommand, LISP ssget) de çalışır: seçim istemi şeffaf komuttan sonra sürer.
    if (isTransparentInput(str) && (this.tool ? !(this.tool.name === 'lispask' && !this.tool.onPoint) : (this.pendingCommand || this.lispSelect || SO.currentSpec(this)))) {
      runTransparent(this, str, (w) => this.resolveTyped(w)); this.r.request(); return;
    }
    if (SO.input(this, str)) return; // Ü3.2: seçim istemi (W, C, F, P, L, ALL…, koordinat) ve pencerenin karşı köşesi
    if (this.tool) {
      if (this.tool.onValue?.(str) || EXT.toolOptions?.[this.tool.name]?.onValue?.(this, str, this.tool)) { this.r.request(); return; }
      if (this.inputHook?.(str)) { this.r.request(); return; } // nokta isteminde OSNAP geçersiz kılma (PER, TAN, FROM…) — eklenti
      // Ü1.5: "<45" açı geçersiz kılma — sonraki nokta tabandan 45° ışınında (AutoCAD "Açı geçersiz kılma: 45")
      const ao = this.tool.onPoint ? parseAngleOverride(str) : null;
      if (ao != null) {
        const b = this.tool.base?.();
        if (!b) { this.app.message(t('Açı geçersiz kılma için önce baz noktası gerekli.'), true); return; }
        this.inputLock = { src: 'override', tool: this.tool, base: [b[0], b[1]], a: (ao * Math.PI) / 180 + (this.ucs?.a || 0) };
        this.app.message(t('Açı geçersiz kılma: {a}°', { a: fmt(ao, 4) }));
        this.refreshCursor(); this.r.request();
        return;
      }
      const p = this.parsePoint(str);
      if (p && this.tool.onPoint) { this.setLastPoint(p); this.tool.onPoint(p); this.pointDone(); this.refreshCursor(); this.r.request(); return; }
      // Ü1.1: istem içinde yazılan komut adı etkin komutu iptal edip başka komut çalıştırmaz (AutoCAD: "Z ↵ E ↵"
      // ya da ÇİZGİ'de "E" seçili nesneleri silmemeli). Komut değiştirmek için önce Esc.
      if (/^[a-zA-ZçğıöşüÇĞİÖŞÜ]+$/.test(str)) {
        // girdi beklemeyen edilgen araçta (KAYDIR) yazılan komut çalışır
        if (!this.tool.onPoint && !this.tool.onValue && COMMANDS[str.toUpperCase()]) { this.run(str); return; }
        if (this.tool.onPoint) { this.app.message(t('Nokta ya da seçenek anahtar sözcüğü gerekli.'), true); return; }
      }
      this.app.message(t('Geçersiz giriş: {input}', { input: str }));
      return;
    }
    this.run(str);
  }

  /** Yazılan komut adını iç ada çevirir (kullanıcı takma adı → çekirdek/eklenti → acad.pgp) */
  resolveTyped(word) {
    const pw = parseCommandWord(word);
    const up = pw.up;
    const al = pw.builtin ? null : this.app.aliases?.[up];
    return al ? resolveCommand(al) : resolveCommand(pw.word, pw.word.toUpperCase());
  }

  parsePoint(str) {
    // Ü1.5: # öneki mutlak koordinat (DYN'de ikinci nokta göreli varsayıldığında); burada zaten mutlaktır
    const s = normCoord(str.replace(/\s+/g, '').replace(/^#(?=[-+\d.*][^]*[,;<])/, ''));
    if (s == null) return null;
    const base = this.ptTool ? this.tool.base?.() : this.selWin?.a ?? SO.methodOf(this)?.pts?.at(-1); // Ü3.1: seçim penceresinde @ ilk köşeye göre
    let m;
    // * öneki: dünya koordinatı (UCS yok sayılır), AutoCAD gibi
    const wcs = s.startsWith('*') || s.startsWith('@*');
    const ss = s.replace('*', '');
    const ua = wcs ? 0 : this.ucs?.a || 0;
    const R = (v) => (wcs ? v : this.rotU(v)), A = (u) => (wcs ? u : this.toW(u));
    // göreli 2B giriş 3B taban noktasında Z'yi korur (@dx,dy ≡ @dx,dy,0)
    const rel = this.ptTool?.atBase?.() || base || this.lastPoint || [0, 0]; // r6: M2P ikinci noktası, araç tabanı, LASTPOINT
    if (s === '@') return rel[2] ? [...rel] : [rel[0], rel[1]]; // son nokta (AutoCAD)
    const bz = rel.length > 2 && Number.isFinite(rel[2]) && (rel === base || rel[2]) ? [rel[2]] : [];
    if ((m = ss.match(/^@(-?[\d.]+)<(-?[\d.]+)$/))) {
      const d = +m[1], u = TR.dir((+m[2] * Math.PI) / 180 + ua); const b = rel; // dir: 90° ve katlarında tam 0/±1
      return [b[0] + d * u[0], b[1] + d * u[1], ...bz];
    }
    if ((m = ss.match(/^@(-?[\d.]+)[,;](-?[\d.]+)$/))) { const b = rel; const v = R([+m[1], +m[2]]); return [b[0] + v[0], b[1] + v[1], ...bz]; }
    if ((m = ss.match(/^(-?[\d.]+)[,;](-?[\d.]+)$/))) return A([+m[1], +m[2]]);
    // 3B nokta: x,y,z ve @dx,dy,dz (Z, UCS dönüşümünden etkilenmez); dönüş [x, y, z]
    if ((m = ss.match(/^@(-?[\d.]+)[,;](-?[\d.]+)[,;](-?[\d.]+)$/))) { const b = rel; const v = R([+m[1], +m[2]]); return [b[0] + v[0], b[1] + v[1], (b[2] || 0) + +m[3]]; }
    if ((m = ss.match(/^(-?[\d.]+)[,;](-?[\d.]+)[,;](-?[\d.]+)$/))) return [...A([+m[1], +m[2]]), +m[3]];
    if ((m = ss.match(/^(-?[\d.]+)<(-?[\d.]+)$/))) { const d = +m[1], u = TR.dir((+m[2] * Math.PI) / 180); return A([d * u[0], d * u[1]]); }
    if ((m = s.match(/^(-?[\d.]+)$/)) && this.ptTool) { // r6: uzantıda mesafe edinilen uçtan ölçülür; ilk noktada da (AutoCAD)
      const q = this.snap?.k === 'ext' && !this.snap.from2 && !this.alignHit ? this.snap.acq : null;
      // taban uzantının üzerindeyse ya da Ortho açıksa olağan doğrudan mesafe (tabandan) geçerlidir
      const own = base && q?.t === 'line' && (this.ortho || Math.abs((base[0] - q.p[0]) * q.d[1] - (base[1] - q.p[1]) * q.d[0]) < 1e-6);
      if (q?.t === 'line' && !own) return [q.p[0] + +m[1] * q.d[0], q.p[1] + +m[1] * q.d[1], ...bz];
    }
    if (m && !base && this.ptTool) { // ilk nokta: iz yolunda edinilen noktadan
      const h = this.alignHit;
      if (h && !h.base && h.paths.length === 1 && h.paths[0].src === 'track' && !this.snap) return TR.alongPath(h.paths[0], this.cursor, +m[1]);
    }
    if (m && base) { // eksi değer: ters yönde (AutoCAD)
      // doğrudan mesafe girişi: imleç yönünde; Ü1.8: iz/polar yolundaysa yol boyunca, iz yolunda edinilen noktadan (AutoCAD)
      const d = +m[1];
      let ah = this.alignHit;
      // eski tabanda çözülmüş hizalama kullanılmaz (nokta kabulünden sonra fare kıpırdamadıysa) — AutoCAD hep geçerli tabandan ölçer
      if (ah && !(ah.base && Math.abs(ah.base[0] - base[0]) < 1e-12 && Math.abs(ah.base[1] - base[1]) < 1e-12)) ah = null;
      if (ah && ah.paths.length === 1 && ah.paths[0].src !== 'ortho' && !this.snap) { const q = TR.alongPath(ah.paths[0], this.cursor, d); return [q[0], q[1], ...bz]; }
      // r6: Ortho doğrultusu imleçten hesaplanmaz (büyük koordinatta açı hatası olurdu); uzak yakalama önerisinde yön farenin yeridir
      const c = this.snap?.far && this.cursorScreen ? this.r.toWorld(...this.cursorScreen) : this.cursor;
      const oh = this.orthoHit && !this.snap && this.orthoHit.o[0] === base[0] && this.orthoHit.o[1] === base[1] ? this.orthoHit : null;
      let u = TR.dir(oh ? oh.a : Math.atan2(c[1] - base[1], c[0] - base[0]));
      if (oh && (c[0] - base[0]) * u[0] + (c[1] - base[1]) * u[1] < 0) u = [-u[0], -u[1]];
      return [base[0] + d * u[0], base[1] + d * u[1], ...bz];
    }
    return null;
  }

  newEntityProps() {
    const L = this.currentLayer;
    if (!this.doc.layers.has(L)) this.doc.addLayer(L);
    return { layer: L, ...colorProps(this.currentColor), lineType: '', isVisible: true, ...currentProps(this.app.doc || this.doc) }; // Ü3.6: CELTYPE, CELTSCALE, CELWEIGHT, CETRANSPARENCY
  }

  /** Geçerli ölçü stili (DIMSTYLE) — yeni ölçülere uygulanır */
  dimProps() {
    const s = this.app.dimStyle || {};
    const h = s.txt || this.app.dimTextHeight || this.defaultTextHeight();
    return { _dimTxt: h, _dimAsz: s.asz || h, _prec: s.prec ?? (this.doc.units === 4 ? 0 : 2), _aprec: s.aprec ?? 0, _dsep: s.dsep || ',', _tick: !!s.tick, _lfac: s.lfac || 1, _suffix: s.suffix || '', styleName: 'VOLTCAD' };
  }

  defaultTextHeight() {
    if (this.app.textHeight) return this.app.textHeight;
    return +(16 / this.r.view.s).toPrecision(2);
  }

  /** İşaretleme (revizyon) katmanı */
  markupLayer() {
    const name = this.app.markupLayer || 'REVİZYON';
    if (!this.doc.layers.has(name)) { this.doc.addLayer(name, '#ff0000'); this.app.onLayers?.(); }
    return { layer: name, colorIndex: 256, isVisible: true };
  }

  // ---------------- Kaplama (overlay) çizimi ----------------
  drawOverlay(ctx, r) {
    this.drawUcsIcon(ctx, r);
    const d = this.drag;
    SEL.drawSelectionOverlay(ctx, r, this);
    // tutamaçlar
    if (!this.ptTool || this.tool.name === 'gripmode') GT.drawGrips(ctx, r, this);
    // araç önizlemesi
    if (this.tool?.preview) {
      ctx.strokeStyle = '#ffb020'; ctx.fillStyle = '#ffb020'; ctx.lineWidth = 1.5;
      this.tool.preview(ctx, r, this.cursor);
    }
    // son ölçüm
    if (this.measure) drawMeasure(ctx, r, this.measure);
    // yakalama işareti
    if (this.snap && this.cursorScreen && !this.drawSnapGlyph?.(ctx, r, this.snap) && ((this.autosnapBits ?? 39) & 1)) { // drawSnapGlyph: eklenti işareti (true: çizildi); AUTOSNAP 1: işaret
      const [x, y] = r.toScreen(this.snap.x, this.snap.y);
      ctx.strokeStyle = '#00e676'; ctx.lineWidth = 2; ctx.beginPath();
      if (this.snap.k === 'end' || this.snap.k === 'node') ctx.rect(x - 6, y - 6, 12, 12);
      else if (this.snap.k === 'mid') { ctx.moveTo(x, y - 7); ctx.lineTo(x + 7, y + 5); ctx.lineTo(x - 7, y + 5); ctx.closePath(); }
      else if (this.snap.k === 'center') ctx.arc(x, y, 6, 0, Math.PI * 2);
      else if (this.snap.k === 'int') { ctx.moveTo(x - 6, y - 6); ctx.lineTo(x + 6, y + 6); ctx.moveTo(x - 6, y + 6); ctx.lineTo(x + 6, y - 6); }
      else if (this.snap.k === 'quad') { ctx.moveTo(x, y - 7); ctx.lineTo(x + 7, y); ctx.lineTo(x, y + 7); ctx.lineTo(x - 7, y); ctx.closePath(); }
      else { ctx.rect(x - 6, y - 6, 12, 12); ctx.moveTo(x - 6, y); ctx.lineTo(x + 6, y); }
      ctx.stroke();
    }
    // kısıtlama simgeleri
    if ((this.app.showConstraints ?? true) && this.doc.constraints?.length && !EXT.constraintOverlay?.(ctx, r, this)) {
      ctx.save(); ctx.font = '11px system-ui, sans-serif'; ctx.textBaseline = 'middle';
      const used = new Map();
      for (const c of this.doc.constraints) {
        for (const side of c.b ? [c.a, c.b] : [c.a]) {
          const it = this.doc.items.get(side.id); if (!it) continue;
          const an = glyphAnchor(it.e, c.type === 'COIN' || (c.type === 'FIX' && side.k) ? side.k : null); if (!an) continue;
          const [x0, y0] = r.toScreen(an.x, an.y);
          const key = `${Math.round(x0 / 6)},${Math.round(y0 / 6)}`; const n = used.get(key) || 0; used.set(key, n + 1);
          const s = CONSTRAINT_GLYPH[c.type] + (c.type === 'LEN' || c.type === 'RAD' ? `=${fmt(c.value, 2)}` : '');
          const w = ctx.measureText(s).width + 8, x = x0 + 8 + n * (w + 2), y = y0 - 12;
          ctx.fillStyle = c.type === 'LEN' || c.type === 'RAD' ? 'rgba(47,124,246,.85)' : 'rgba(60,64,72,.9)'; ctx.fillRect(x, y - 8, w, 16);
          ctx.fillStyle = '#fff'; ctx.fillText(s, x + 4, y);
        }
      }
      ctx.restore();
    }
    // Ü1.8: OTRACK edinilmiş noktalar (+) ve hizalama yolları (iz: sonsuz doğru, polar: tabandan ışın), AutoCAD ipucu
    const tracking = (this.otrack || this.tracks?.some((q) => q.tmp)) && this.tool;
    if (tracking && this.tracks?.length) {
      ctx.save(); ctx.strokeStyle = r.colors?.track || '#00e676'; ctx.lineWidth = 1;
      for (const q of this.tracks) { const [x, y] = r.toScreen(q.x, q.y); ctx.beginPath(); ctx.moveTo(x - 4, y); ctx.lineTo(x + 4, y); ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4); ctx.stroke(); }
      ctx.restore();
    }
    const ah = this.alignHit;
    if (ah && this.cursorScreen) {
      ctx.save(); ctx.setLineDash([2, 4]); ctx.strokeStyle = r.colors?.track || 'rgba(0,230,118,.8)'; ctx.lineWidth = 1;
      const tp = SYSVARS.get('TRACKPATH') | 0; // Ü5.5: 1 iz yolu imlece kadar, 2 polar yolu gizli
      const far = 1e7 / Math.max(1e-12, r.view.s);
      for (const l of ah.paths) {
        if (l.src === 'ortho' || (l.ray && (tp & 2))) continue;
        const ux = Math.cos(l.a), uy = Math.sin(l.a);
        const near = !l.ray && (tp & 1);
        const p0 = l.ray || near ? r.toScreen(l.o[0], l.o[1]) : r.toScreen(l.o[0] - ux * far, l.o[1] - uy * far);
        const p1 = near ? r.toScreen(ah.x ?? this.cursor[0], ah.y ?? this.cursor[1]) : r.toScreen(l.o[0] + ux * far, l.o[1] + uy * far);
        ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
      }
      ctx.setLineDash([]);
      if (ah.kind === 'int') { const [cx, cy] = r.toScreen(ah.x, ah.y); ctx.beginPath(); ctx.moveTo(cx - 4, cy - 4); ctx.lineTo(cx + 4, cy + 4); ctx.moveTo(cx + 4, cy - 4); ctx.lineTo(cx - 4, cy + 4); ctx.stroke(); }
      ctx.restore();
      if ((this.autosnapBits ?? 39) & 32) label(ctx, r, this.cursor, trackTip(ah));
    }
    // dinamik giriş (DYN): istem ve yazılan değer imlecin yanında
    if (this.dyn && !this.dynUi && this.cursorScreen && this.tool && this.tool.name !== 'pan') { // dynUi: src/ext/dyninput.js (Ü1.5)
      const [cx, cy] = this.cursorScreen;
      const p = (this.tool.prompt || '').replace(/^[^—]*—\s*/, '');
      const typed = this.app.cmdText?.() || '';
      ctx.save(); ctx.font = '12px system-ui, sans-serif';
      const l1 = p.length > 60 ? p.slice(0, 58) + '…' : p, l2 = typed ? `› ${typed}` : '';
      const w = Math.max(ctx.measureText(l1).width, ctx.measureText(l2).width) + 14;
      ctx.fillStyle = 'rgba(28,32,40,.92)'; ctx.strokeStyle = '#2c5596';
      ctx.fillRect(cx + 18, cy - 44, w, l2 ? 36 : 20); ctx.strokeRect(cx + 18.5, cy - 43.5, w, l2 ? 36 : 20);
      ctx.fillStyle = '#e6e9ef'; ctx.fillText(l1, cx + 25, cy - 30);
      if (l2) { ctx.fillStyle = '#ffd27a'; ctx.fillText(l2, cx + 25, cy - 13); }
      ctx.restore();
    }
    // artı imleci
    drawCursor(ctx, r, this, SO.isSelecting(this) || this.picking); // Ü5.5: artı ve seçim kutusu
  }
}

// ---------------- Araçlar ----------------
function linePath(ctx, r, pts) {
  ctx.beginPath();
  pts.forEach((p, i) => { const [x, y] = r.toScreen(p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.stroke();
}

function drawMeasure(ctx, r, m) {
  ctx.save();
  ctx.strokeStyle = '#ff4fd8'; ctx.fillStyle = 'rgba(255,79,216,.12)'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 3]);
  ctx.beginPath();
  m.pts.forEach((p, i) => { const [x, y] = r.toScreen(p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  if (m.closed) { ctx.closePath(); ctx.fill(); }
  ctx.stroke(); ctx.setLineDash([]);
  if (m.label) {
    const [x, y] = r.toScreen(m.at[0], m.at[1]);
    ctx.font = '12px system-ui, sans-serif';
    const lines = m.label.split('\n');
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 12;
    ctx.fillStyle = 'rgba(20,20,28,.88)'; ctx.fillRect(x + 10, y - 8, w, lines.length * 16 + 8);
    ctx.fillStyle = '#fff'; lines.forEach((l, i) => ctx.fillText(l, x + 16, y + 10 + i * 16));
  }
  ctx.restore();
}

function cloudVerts(x0, y0, x1, y1, arc) {
  const corners = [[Math.min(x0, x1), Math.min(y0, y1)], [Math.max(x0, x1), Math.min(y0, y1)], [Math.max(x0, x1), Math.max(y0, y1)], [Math.min(x0, x1), Math.max(y0, y1)]];
  const v = [];
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.round(L / arc));
    for (let k = 0; k < n; k++) v.push({ x: a[0] + ((b[0] - a[0]) * k) / n, y: a[1] + ((b[1] - a[1]) * k) / n, bulge: 0.55 });
  }
  return v;
}

const TOOLS = {
  pan: () => ({ prompt: t('Kaydır: sürükleyin (Esc: çıkış)') }),
  zoom: (ed) => zoomTool(ed, { linePath }), // Ü1.3: src/cmdline/zoom.js

  // Ü1.10: AutoCAD istem sırasıyla yazılan komutlar — src/commands/ (tablo: docs/features/komut-esligi.md)
  line: C1.lineTool, pline: C1.plineTool, circle: C1.circleTool, arc: C1.arcTool, ellipse: C1.ellipseTool, rect: C1.rectTool,
  polygon: C1.polygonTool, spline: C1.splineTool, xline: C1.xlineTool, ray: C1.rayTool, point: C1.pointTool,
  divide: (ed) => C1.divideTool(ed, false), measure: (ed) => C1.divideTool(ed, true),
  move: (ed) => C2.transformTool(ed, false), copy: (ed) => C2.transformTool(ed, true), fillet: C2.filletTool, chamfer: C2.chamferTool,
  stretch: C2.stretchTool, break: C2.breakTool, join: C2.joinTool, lengthen: C2.lengthenTool, align: C2.alignTool, pedit: peditTool,
  dist: C3.distTool, area: C3.areaTool, idpoint: C3.idTool,
  // offset: src/ext/offset2d.js · trim / extend: src/ext/trimmodes.js · diziler: src/ext/arrays.js · matchprop: src/ext/geomtools.js

  plotwin: (ed) => {
    const t = {
      prompt: i18n.t('YAZDIRMA PENCERESİ — İlk köşe'), pts: [],
      base: () => t.pts[0],
      onPoint(p) {
        if (!t.pts.length) { t.pts.push(p); ed.setPrompt(i18n.t('YAZDIRMA PENCERESİ — Karşı köşe')); return; }
        const a = t.pts[0];
        ed.app.setPlotWindow?.([Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[0], p[0]), Math.max(a[1], p[1])]);
        ed.finishTool();
        ed.app.plotDialog?.();
      },
      preview(ctx, r, c) { if (t.pts.length) { const a = t.pts[0]; ctx.setLineDash([6, 4]); linePath(ctx, r, [a, [c[0], a[1]], c, [a[0], c[1]], a]); ctx.setLineDash([]); } },
    };
    return t;
  },

  text: (ed) => ({
    prompt: t('YAZI — Yerleştirme noktası'),
    async onPoint(p) {
      const res = await ed.app.askText({ title: t('Yazı ekle'), text: '', height: ed.defaultTextHeight(), rotation: +(((ed.ucs?.a || 0) * 180) / Math.PI).toFixed(6) });
      if (res && res.text) {
        ed.app.textHeight = res.height;
        const lines = res.text.split('\n');
        const ents = lines.length > 1
          ? [{ type: 'MTEXT', ...ed.newEntityProps(), insertionPoint: { x: p[0], y: p[1], z: 0 }, textHeight: res.height, rectWidth: 0, attachmentPoint: 1, text: lines.join('\\P'), rotation: (res.rotation * Math.PI) / 180, styleName: 'Standard', lineSpacing: 1 }]
          : [{ type: 'TEXT', ...ed.newEntityProps(), text: res.text, startPoint: { x: p[0], y: p[1] }, endPoint: { x: 0, y: 0 }, textHeight: res.height, rotation: (res.rotation * Math.PI) / 180, xScale: 1, halign: 0, valign: 0, styleName: 'Standard' }];
        ed.doc.addEntities(t('Yazı'), ents);
      }
      ed.finishTool();
    },
  }),

  cloud: (ed) => {
    const t = {
      prompt: i18n.t('REVİZYON BULUTU — İlk köşe'), pts: [],
      base: () => t.pts[0],
      onPoint(p) {
        if (!t.pts.length) { t.pts.push(p); ed.setPrompt(i18n.t('REVİZYON BULUTU — Karşı köşe')); return; }
        const a = t.pts[0];
        const arc = Math.max(Math.abs(p[0] - a[0]), Math.abs(p[1] - a[1])) / 8;
        ed.doc.addEntities(i18n.t('Revizyon bulutu'), [{ type: 'LWPOLYLINE', ...ed.markupLayer(), flag: 1, constantWidth: 0, vertices: cloudVerts(a[0], a[1], p[0], p[1], arc) }]);
        ed.finishTool(i18n.t('Revizyon bulutu eklendi (katman: {layer})', { layer: ed.markupLayer().layer }));
      },
      preview(ctx, r, c) {
        if (!t.pts.length) return;
        const a = t.pts[0];
        const arc = Math.max(Math.abs(c[0] - a[0]), Math.abs(c[1] - a[1])) / 8 || 1;
        const v = cloudVerts(a[0], a[1], c[0], c[1], arc);
        const pts = bulgePts(v, true);
        const P = []; for (let i = 0; i < pts.length; i += 2) P.push([pts[i], pts[i + 1]]);
        linePath(ctx, r, P);
      },
    };
    return t;
  },

  note: (ed) => {
    const t = {
      prompt: i18n.t('NOT — Ok ucu noktası'), pts: [],
      base: () => t.pts.at(-1),
      onPoint(p) {
        t.pts.push(p);
        if (t.pts.length === 1) ed.setPrompt(i18n.t('NOT — Yazı konumu (kırılma noktası)'));
        else t.finish();
      },
      async finish() {
        if (t.pts.length < 2) { ed.finishTool(); return; }
        const [tip, elbow] = t.pts;
        const h = ed.defaultTextHeight();
        const res = await ed.app.askText({ title: i18n.t('Revizyon notu'), text: '', height: h, rotation: 0 });
        if (!res || !res.text) { ed.finishTool(); return; }
        const L = ed.markupLayer();
        const nb = EXT.noteBuilder?.(ed, { tip, elbow, text: res.text, height: res.height, props: L }); // d3b/annot: yerel MLEADER (NOTEMLEADER)
        if (nb?.length) { ed.doc.addEntities(i18n.t('Revizyon notu'), nb); ed.app.textHeight = res.height; ed.finishTool(i18n.t('Not eklendi')); return; }
        const dir = elbow[0] >= tip[0] ? 1 : -1;
        const land = [elbow[0] + dir * res.height * 1.5, elbow[1]];
        const a = Math.atan2(elbow[1] - tip[1], elbow[0] - tip[0]);
        const s = res.height * 1.2, w = 0.3;
        const p1 = [tip[0] + s * Math.cos(a - w), tip[1] + s * Math.sin(a - w)], p2 = [tip[0] + s * Math.cos(a + w), tip[1] + s * Math.sin(a + w)];
        const lines = res.text.split('\n');
        const textEnt = lines.length > 1
          ? { type: 'MTEXT', ...L, insertionPoint: { x: land[0] + dir * res.height * 0.4, y: land[1] + res.height * 0.5 * lines.length * 1.667 }, textHeight: res.height, rectWidth: 0, attachmentPoint: dir > 0 ? 4 : 6, text: lines.join('\\P'), rotation: 0, lineSpacing: 1 }
          : { type: 'TEXT', ...L, text: res.text, startPoint: { x: land[0] + dir * res.height * 0.4, y: land[1] }, endPoint: { x: land[0] + dir * res.height * 0.4, y: land[1] }, textHeight: res.height, rotation: 0, xScale: 1, halign: dir > 0 ? 0 : 2, valign: 2 };
        if (lines.length > 1) textEnt.insertionPoint.y = land[1];
        ed.doc.addEntities(i18n.t('Revizyon notu'), [
          { type: 'LWPOLYLINE', ...L, flag: 0, constantWidth: 0, vertices: [tip, elbow, land].map(([x, y]) => ({ x, y, bulge: 0 })) },
          { type: 'SOLID', ...L, corner1: { x: tip[0], y: tip[1] }, corner2: { x: p1[0], y: p1[1] }, corner3: { x: p2[0], y: p2[1] }, corner4: { x: p2[0], y: p2[1] }, extrusionDirection: { x: 0, y: 0, z: 1 } },
          textEnt,
        ]);
        ed.app.textHeight = res.height;
        ed.finishTool(i18n.t('Not eklendi'));
      },
      preview(ctx, r, c) { if (t.pts.length) linePath(ctx, r, [...t.pts, c]); },
    };
    return t;
  },

  // Ü1.2: DÖNDÜR — "Baz noktasını belirtin:", "Dönme açısını belirtin veya [Kopya/Referans] <son>:",
  // Referans: "Referans açıyı belirtin <0>:" (sayı ya da iki nokta), "Yeni açıyı belirtin veya [Noktalar] <0>:"
  rotate: (ed) => {
    const ids = [...ed.sel];
    let t;
    const ttl = () => (t.copy ? i18n.t('DÖNDÜR (kopya)') : i18n.t('DÖNDÜR'));
    const ang = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
    function apply(angle) {
      ed.app.rotAngle = Math.round(((angle * 180) / Math.PI) * 1e6) / 1e6; // AutoCAD: sonraki DÖNDÜR'de varsayılan
      if (Math.abs(angle) < 1e-12 && !t.copy) { ed.finishTool(); return; }
      const [bx, by] = t.pts[0];
      const m = mul(translate(bx, by), mul(rotate(angle), translate(-bx, -by)));
      ed.doc.transformIds((t.copy ? i18n.t('Döndür {deg}° (kopya)', { deg: fmt(deg(angle), 2) }) : i18n.t('Döndür {deg}°', { deg: fmt(deg(angle), 2) })), ids, m, t.copy);
      ed.selectionChanged();
      ed.finishTool((t.copy ? i18n.t('{n} nesne {deg}° döndürüldü (kopyası)', { n: ids.length, deg: fmt((angle * 180) / Math.PI, 2) }) : i18n.t('{n} nesne {deg}° döndürüldü', { n: ids.length, deg: fmt((angle * 180) / Math.PI, 2) })));
    }
    const base = () => askPrompt(ed, t, i18n.t('Baz noktasını belirtin'), { title: ttl(), onPoint: (p) => { t.pts = [p]; angle(); } });
    const angle = () => { t.ref = null; askPrompt(ed, t, i18n.t('Dönme açısını belirtin'), {
      title: ttl(), keywords: [KW.copy, KW.reference], inputKind: 'angle', points: true, default: ed.app.rotAngle ?? 0,
      onValue: (d) => apply((d * Math.PI) / 180),
      onPoint: (p) => apply(ang(t.pts[0], p)),
      onKeyword: (id) => {
        if (id === 'copy') { t.copy = !t.copy; ed.app.message(t.copy ? i18n.t('Seçili nesnelerin kopyası döndürülüyor.') : i18n.t('Seçili nesnelerin kendisi döndürülüyor.')); angle(); return; }
        refAngle();
      },
    }); };
    const refAngle = () => { t.ref = 'ref'; askPrompt(ed, t, i18n.t('Referans açıyı belirtin'), {
      title: ttl(), inputKind: 'angle', points: true, default: 0,
      onValue: (d) => { t.refAng = (d * Math.PI) / 180; newAngle(); },
      onPoint: (p) => { t.refPts = [p]; t.ref = 'pick2'; askPrompt(ed, t, i18n.t('İkinci noktayı belirtin'), { title: ttl(), onPoint: (q) => { t.refAng = ang(p, q); newAngle(); } }); },
    }); };
    const newAngle = () => { t.ref = 'new'; askPrompt(ed, t, i18n.t('Yeni açıyı belirtin'), {
      title: ttl(), keywords: [KW.points], inputKind: 'angle', points: true, default: 0,
      onValue: (d) => apply((d * Math.PI) / 180 - t.refAng),
      onPoint: (p) => apply(ang(t.pts[0], p) - t.refAng),
      onKeyword: () => { t.ref = 'pts1'; askPrompt(ed, t, i18n.t('İlk noktayı belirtin'), { title: ttl(), onPoint: (p) => {
        t.newPts = [p]; t.ref = 'pts2'; askPrompt(ed, t, i18n.t('İkinci noktayı belirtin'), { title: ttl(), onPoint: (q) => apply(ang(p, q) - t.refAng) });
      } }); },
    }); };
    return promptTool(ed, {
      pts: [], skipSnapIds: new Set(), copy: false, ref: null, refPts: [], refAng: 0, newPts: [],
      base: () => (t.ref === 'pick2' ? t.refPts[0] : t.ref === 'pts2' ? t.newPts[0] : t.pts[0]),
      start(tt) { t = tt; base(); },
      preview(ctx, r, c) {
        if (!t.pts.length || t.ref === 'ref' || t.ref === 'pts1') return;
        if (t.ref === 'pick2') { linePath(ctx, r, [t.refPts[0], c]); return; }
        const [bx, by] = t.pts[0];
        const a = (t.ref === 'pts2' ? ang(t.newPts[0], c) : Math.atan2(c[1] - by, c[0] - bx)) - (t.ref === 'new' || t.ref === 'pts2' ? t.refAng : 0);
        linePath(ctx, r, [t.ref === 'pts2' ? t.newPts[0] : t.pts[0], c]);
        previewPrims(ctx, r, ed, ids, mul(translate(bx, by), mul(rotate(a), translate(-bx, -by))));
        label(ctx, r, c, `${fmt(deg(a), 2)}°`);
      },
    });
  },

  // Ü1.2: ÖLÇEKLE — "Baz noktasını belirtin:", "Ölçek çarpanını belirtin veya [Kopya/Referans] <1>:",
  // Referans: "Referans uzunluğunu belirtin <1>:" (sayı ya da iki nokta), "Yeni uzunluğu belirtin veya [Noktalar] <1>:"
  scale: (ed) => {
    const ids = [...ed.sel];
    let t;
    const ttl = () => (t.copy ? i18n.t('ÖLÇEKLE (kopya)') : i18n.t('ÖLÇEKLE'));
    const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
    function apply(f) {
      if (!(f > 0)) { ed.app.message(i18n.t('Ölçek çarpanı pozitif olmalı'), true); return; }
      ed.app.scaleF = f;
      if (Math.abs(f - 1) < 1e-12 && !t.copy) { ed.finishTool(); return; }
      ed.doc.transformIds((t.copy ? i18n.t('Ölçekle ×{f} (kopya)', { f: fmt(f, 4) }) : i18n.t('Ölçekle ×{f}', { f: fmt(f, 4) })), ids, t.m(f), t.copy);
      ed.selectionChanged(); ed.finishTool((t.copy ? i18n.t('{n} nesne ×{f} ölçeklendi (kopyası)', { n: ids.length, f: fmt(f, 4) }) : i18n.t('{n} nesne ×{f} ölçeklendi', { n: ids.length, f: fmt(f, 4) })));
    }
    const base = () => askPrompt(ed, t, i18n.t('Baz noktasını belirtin'), { title: ttl(), onPoint: (p) => { t.pts = [p]; factor(); } });
    const factor = () => { t.ref = null; askPrompt(ed, t, i18n.t('Ölçek çarpanını belirtin'), {
      title: ttl(), keywords: [KW.copy, KW.reference], inputKind: 'real', points: true, positive: true, default: ed.app.scaleF ?? 1,
      onValue: apply,
      onPoint: (p) => apply(dist(t.pts[0], p)),
      onKeyword: (id) => {
        if (id === 'copy') { t.copy = !t.copy; ed.app.message(t.copy ? i18n.t('Seçili nesnelerin kopyası ölçekleniyor.') : i18n.t('Seçili nesnelerin kendisi ölçekleniyor.')); factor(); return; }
        refLen();
      },
    }); };
    const refLen = () => { t.ref = 'ref'; askPrompt(ed, t, i18n.t('Referans uzunluğunu belirtin'), {
      title: ttl(), inputKind: 'distance', points: true, positive: true, default: t.refLen,
      onValue: (n) => { t.refLen = n; newLen(); },
      onPoint: (p) => { t.refPts = [p]; t.ref = 'pick2'; askPrompt(ed, t, i18n.t('İkinci noktayı belirtin'), { title: ttl(), onPoint: (q) => { const d = dist(p, q); if (!(d > 0)) { ed.app.message(i18n.t('Referans uzunluk sıfır olamaz'), true); return; } t.refLen = d; newLen(); } }); },
    }); };
    const newLen = () => { t.ref = 'new'; askPrompt(ed, t, i18n.t('Yeni uzunluğu belirtin'), {
      title: ttl(), keywords: [KW.points], inputKind: 'distance', points: true, positive: true, default: 1,
      onValue: (n) => apply(n / t.refLen),
      onPoint: (p) => apply(dist(t.pts[0], p) / t.refLen),
      onKeyword: () => { t.ref = 'pts1'; askPrompt(ed, t, i18n.t('İlk noktayı belirtin'), { title: ttl(), onPoint: (p) => {
        t.newPts = [p]; t.ref = 'pts2'; askPrompt(ed, t, i18n.t('İkinci noktayı belirtin'), { title: ttl(), onPoint: (q) => apply(dist(p, q) / t.refLen) });
      } }); },
    }); };
    return promptTool(ed, {
      pts: [], skipSnapIds: new Set(ids), copy: false, ref: null, refPts: [], refLen: 1, newPts: [],
      base: () => (t.ref === 'pick2' ? t.refPts[0] : t.ref === 'pts2' ? t.newPts[0] : t.pts[0]),
      start(tt) { t = tt; base(); },
      m(f) { const [bx, by] = t.pts[0]; return mul(translate(bx, by), mul(scaleM(f, f), translate(-bx, -by))); },
      preview(ctx, r, c) {
        if (!t.pts.length || t.ref === 'ref' || t.ref === 'pts1') return;
        if (t.ref === 'pick2') { linePath(ctx, r, [t.refPts[0], c]); return; }
        const from = t.ref === 'pts2' ? t.newPts[0] : t.pts[0];
        const d = dist(from, c);
        const f = t.ref === 'new' || t.ref === 'pts2' ? d / t.refLen : d;
        linePath(ctx, r, [from, c]);
        if (f > 0) previewPrims(ctx, r, ed, ids, t.m(f));
        label(ctx, r, c, `×${fmt(f, 3)}`);
      },
    });
  },

  // Ü1.2: AYNALA — "Ayna çizgisinin ilk noktasını belirtin:", "…ikinci noktasını belirtin:",
  // "Kaynak nesneler silinsin mi? [Evet/Hayır] <Hayır>:"
  mirror: (ed) => {
    const ids = [...ed.sel];
    const title = i18n.t('AYNALA');
    let t;
    const done = (del) => { ed.doc.transformIds(del ? i18n.t('Aynala (taşı)') : i18n.t('Aynala'), ids, t.m, !del); ed.selectionChanged(); ed.finishTool(i18n.t('{length} nesne aynalandı', { length: ids.length })); };
    const p1 = () => askPrompt(ed, t, i18n.t('Ayna çizgisinin ilk noktasını belirtin'), { title, onPoint: (p) => { t.pts = [p]; p2(); } });
    const p2 = () => askPrompt(ed, t, i18n.t('Ayna çizgisinin ikinci noktasını belirtin'), { title, onPoint: (p) => {
      if (Math.hypot(p[0] - t.pts[0][0], p[1] - t.pts[0][1]) < 1e-12) return;
      t.m = t.mat(t.pts[0], p); t.p2 = p;
      askPrompt(ed, t, i18n.t('Kaynak nesneler silinsin mi?'), { title, keywords: [KW.yes, KW.no], default: 'no', inputKind: 'keyword', onKeyword: (id) => done(id === 'yes') });
    } });
    return promptTool(ed, {
      pts: [], m: null,
      base: () => t.pts[0],
      start(tt) { t = tt; if (cv(ed, 'MIRRTEXT') === 1) ed.app.message(i18n.t('MIRRTEXT = 1 desteklenmiyor: yazılar okunur kalır'), true); p1(); },
      mat(a, b) {
        const an = Math.atan2(b[1] - a[1], b[0] - a[0]);
        const c = Math.cos(2 * an), s = Math.sin(2 * an);
        return mul(translate(a[0], a[1]), mul([c, s, s, -c, 0, 0], translate(-a[0], -a[1])));
      },
      preview(ctx, r, c) {
        if (!t.pts.length) return;
        const q = t.p2 || c;
        if (Math.hypot(q[0] - t.pts[0][0], q[1] - t.pts[0][1]) < 1e-12) return;
        ctx.setLineDash([8, 4]); linePath(ctx, r, [t.pts[0], q]); ctx.setLineDash([]);
        previewPrims(ctx, r, ed, ids, t.m || t.mat(t.pts[0], q));
      },
    });
  },

  hatch: (ed) => {
    const ok = (it) => it && (((it.e.type === 'LWPOLYLINE' || it.e.type === 'POLYLINE2D') && (it.e.flag & 1)) || it.e.type === 'CIRCLE' || !!EXT.hatchBoundaryOk?.(it.e));
    const picked = new Set([...ed.sel].filter((id) => ok(ed.doc.items.get(id))));
    const rings = [];
    ed.sel.clear(); for (const id of picked) ed.sel.add(id); ed.selectionChanged();
    const status = () => i18n.t('TARAMA — {n} sınır; iç noktaya tıklayın veya kapalı nesne seçin; Enter: desen seç{hint}', { n: picked.size + rings.length, hint: EXT.toolOptions?.hatch?.hint?.(ed) ?? '' });
    const t = {
      picking: true, prompt: status(),
      onPoint(p) {
        const id = ed.hitTest(p[0], p[1], ed.tol(5), ok);
        if (id != null) {
          if (picked.has(id)) { picked.delete(id); ed.sel.delete(id); } else { picked.add(id); ed.sel.add(id); }
          ed.selectionChanged(); ed.setPrompt(status()); return;
        }
        const ring = EXT.ringFinder ? EXT.ringFinder(ed, p, 'hatch') : findBoundary(ed.doc, p[0], p[1], ed.r.viewRect());
        if (!ring) { ed.app.message(EXT.ringFinder ? i18n.t('Kapalı sınır bulunamadı (açıklık varsa T ile boşluk toleransı — HPGAPTOL — verin)') : i18n.t('Kapalı sınır bulunamadı (alan görünür ekranda tamamen kapalı olmalı)'), true); return; }
        rings.push(Object.assign(ring, { seed: [p[0], p[1]] })); ed.setPrompt(status());
      },
      async finish() {
        if (!picked.size && !rings.length) { ed.finishTool(); return; }
        const res = await ed.app.askHatch?.({ scale: ed.app.hatchScale || +((12 / ed.r.view.s) / 3.175).toPrecision(2) });
        if (!res) { ed.finishTool(); return; }
        ed.app.hatchScale = res.scale;
        const paths = [...picked].map((id) => boundaryPath(ed.doc.items.get(id).e));
        for (const r of rings) { const v = []; for (let i = 0; i < r.length; i += 2) v.push({ x: r[i], y: r[i + 1], bulge: 0 }); paths.push({ boundaryPathTypeFlag: 3, hasBulge: false, isClosed: true, numberOfVertices: v.length, vertices: v }); }
        ed.doc.addEntities(i18n.t('Tarama {pattern}', { pattern: res.pattern }), EXT.hatchBuilder?.(ed, { paths, ids: [...picked], rings, res }) || [makeHatch(ed, paths, res)]); // .PAT/gradyan/ilişkili: src/ext/hatch2.js
        ed.sel.clear(); ed.selectionChanged();
        ed.finishTool(i18n.t('Tarama eklendi: {pattern}', { pattern: res.pattern }));
      },
      preview(ctx, r) {
        ctx.fillStyle = 'rgba(255,176,32,.18)'; ctx.strokeStyle = '#ffb020';
        for (const rg of rings) { ctx.beginPath(); for (let i = 0; i < rg.length; i += 2) { const [x, y] = r.toScreen(rg[i], rg[i + 1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.closePath(); ctx.fill(); ctx.stroke(); }
      },
    };
    return t;
  },

  imageplace: (ed) => {
    const t = {
      prompt: i18n.t('RESİM — Sol alt köşeyi seçin'), pts: [],
      base: () => t.pts[0],
      img: ed.app.pendingImage,
      make(p0, widthWorld) {
        const im = t.img;
        const k = widthWorld / im.w;
        return { type: 'IMAGE', ...ed.newEntityProps(), _src: im.src, position: { x: p0[0], y: p0[1], z: 0 }, uPixel: { x: k, y: 0, z: 0 }, vPixel: { x: 0, y: k, z: 0 }, imageSize: { x: im.w, y: im.h }, _opacity: 0.6, _name: im.name };
      },
      onPoint(p) {
        if (!t.pts.length) {
          t.pts.push(p);
          if (t.img.pxWorld) { ed.doc.addEntities(i18n.t('Resim ekle'), [t.make(p, t.img.pxWorld * t.img.w)]); ed.finishTool(i18n.t('{name} gerçek ölçekte eklendi', { name: t.img.name })); return; }
          ed.setPrompt(i18n.t('RESİM — Sağ kenar noktası (genişlik) veya genişlik değeri yazın'));
          return;
        }
        const w = Math.hypot(p[0] - t.pts[0][0], p[1] - t.pts[0][1]);
        if (w > 0) ed.doc.addEntities(i18n.t('Resim ekle'), [t.make(t.pts[0], w)]);
        ed.finishTool(i18n.t('{name} eklendi — ölçek için SC (referans uzunluk) kullanabilirsiniz', { name: t.img.name }));
      },
      onValue(s) { const v = parseVal(s); if (t.pts.length && v > 0) { ed.doc.addEntities(i18n.t('Resim ekle'), [t.make(t.pts[0], v)]); ed.finishTool(i18n.t("{name} eklendi", { name: t.img.name })); return true; } return false; },
      preview(ctx, r, c) {
        const p0 = t.pts[0] || c;
        const w = t.pts.length ? Math.hypot(c[0] - p0[0], c[1] - p0[1]) : (t.img.pxWorld ? t.img.pxWorld * t.img.w : 0);
        if (!w) return;
        const h = (w * t.img.h) / t.img.w;
        linePath(ctx, r, [p0, [p0[0] + w, p0[1]], [p0[0] + w, p0[1] + h], [p0[0], p0[1] + h], p0]);
      },
    };
    return t;
  },

  light: (ed) => ({
    picking: true, // r6: iç nokta ve nesne tıklaması yakalanmaz (uzak uç/orta noktası tohumu duvara çekerdi)
    prompt: t('AYDINLATMA — Oda içine tıklayın veya oda sınırı (kapalı polyline) seçin'),
    onPoint(p) {
      const id = ed.hitTest(p[0], p[1], ed.tol(4), (it) => (it.e.type === 'LWPOLYLINE' || it.e.type === 'POLYLINE2D') && (it.e.flag & 1));
      let ring = null;
      if (id != null) ring = bulgePts(ed.doc.items.get(id).e.vertices, true);
      else ring = EXT.ringFinder ? EXT.ringFinder(ed, p, 'light') : findBoundary(ed.doc, p[0], p[1], ed.r.viewRect());
      if (!ring) { ed.app.message(EXT.ringFinder ? t('Kapalı oda sınırı bulunamadı (açıklık varsa HPGAPTOL ile boşluk toleransı verin)') : t('Kapalı oda sınırı bulunamadı (oda ekranda tamamen görünmeli)'), true); return; }
      ed.finishTool();
      ed.app.lightDialog?.(ring);
    },
  }),

  tableplace: (ed) => ({
    prompt: t('TABLO — Sol üst köşe'),
    onPoint(p) { ed.app.placeTable?.(p); ed.finishTool(); },
    preview(ctx, r, c) { const T = ed.app.pendingTable; if (!T) return; const W = T.grid[0].length * T.w * 0.8, H = T.grid.length * T.h * 2; linePath(ctx, r, [c, [c[0] + W, c[1]], [c[0] + W, c[1] - H], [c[0], c[1] - H], c]); },
  }),

  delcon: (ed) => ({
    picking: true,
    prompt: t('KISITLAMA SİL — Nesneye tıklayın (tüm kısıtlamaları kaldırılır)'),
    onPoint(p) {
      const id = ed.hitTest(p[0], p[1], ed.tol(8));
      if (id == null) return;
      const d = ed.doc, gone = d.constraints.filter((c) => c.a.id === id || c.b?.id === id);
      if (!gone.length) { ed.app.message(t('Bu nesnede kısıtlama yok')); return; }
      const drop = () => { d.constraints = d.constraints.filter((c) => !gone.includes(c)); };
      drop();
      d.commit(t('Kısıtlama sil'), [], { undo: () => d.constraints.push(...gone), redo: drop });
      ed.app.message(t('{length} kısıtlama kaldırıldı', { length: gone.length })); ed.r.requestOverlay();
    },
  }),

  panelplace: (ed) => ({
    prompt: t('TEK HAT ŞEMASI — Sol üst köşeyi seçin'),
    onPoint(p) { ed.app.placePanel?.(p); ed.finishTool(); },
  }),

  areapick: (ed) => {
    let total = 0, n = 0;
    const t = {
      picking: true,
      prompt: i18n.t('ALAN (iç nokta) — Ölçülecek alanın içine tıklayın (toplam alınır; Enter: bitir)'),
      rings: [],
      onPoint(p) {
        const ring = EXT.ringFinder ? EXT.ringFinder(ed, p, 'area') : findBoundary(ed.doc, p[0], p[1], ed.r.viewRect());
        if (!ring) { ed.app.message(EXT.ringFinder ? i18n.t('Kapalı sınır bulunamadı (açıklık varsa HPGAPTOL ile boşluk toleransı verin)') : i18n.t('Kapalı sınır bulunamadı (alan ekranda tamamen görünmeli)'), true); return; }
        let A = 0, P = 0;
        for (let i = 0; i < ring.length; i += 2) { const j = (i + 2) % ring.length; A += ring[i] * ring[j + 1] - ring[j] * ring[i + 1]; P += Math.hypot(ring[j] - ring[i], ring[j + 1] - ring[i + 1]); }
        A = Math.abs(A) / 2; total += A; n++;
        t.rings.push(ring);
        const u = ed.unitName(), toM2 = u === 'mm' ? 1e-6 : u === 'cm' ? 1e-4 : u === 'm' ? 1 : null;
        const pts = []; for (let i = 0; i < ring.length; i += 2) pts.push([ring[i], ring[i + 1]]);
        const lbl = i18n.t('Alan: {A} {u}²{m2}\nÇevre: {P} {u}', { A: fmt(A), u, m2: toM2 && u !== 'm' ? ` = ${fmt(A * toM2, 3)} m²` : '', P: fmt(P) }) + (n > 1 ? '\n' + i18n.t('Toplam ({n}): {total}', { n, total: toM2 ? fmt(total * toM2, 3) + ' m²' : fmt(total) }) : '');
        ed.measure = { pts, closed: true, label: lbl, at: p };
        ed.app.message(lbl.replace(/\n/g, '  |  '));
      },
      preview(ctx, r) {
        ctx.fillStyle = 'rgba(255,79,216,.10)';
        for (const rg of t.rings.slice(0, -1)) { ctx.beginPath(); for (let i = 0; i < rg.length; i += 2) { const [x, y] = r.toScreen(rg[i], rg[i + 1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.closePath(); ctx.fill(); }
      },
    };
    return t;
  },

  block: (ed) => {
    const ids = [...ed.sel];
    const t = {
      prompt: i18n.t('BLOK OLUŞTUR — {length} nesne; baz (ekleme) noktasını seçin', { length: ids.length }), pts: [],
      async onPoint(p) {
        const name = await ed.app.askName?.(i18n.t('Blok adı'), suggestBlockName(ed.doc));
        if (!name) { ed.finishTool(); return; }
        if (ed.doc.blocks.has(name)) { ed.app.message(i18n.t('"{name}" adında blok zaten var', { name }), true); ed.finishTool(); return; }
        const m = translate(-p[0], -p[1]);
        const ents = ids.map((id) => { const e = structuredClone(ed.doc.items.get(id).e); freshIdentity(ed.doc, e, { uid: true }); transformEntity(e, m); return e; });
        ed.doc.blocks.set(name, { name, basePoint: { x: 0, y: 0, z: 0 }, entities: ents });
        const ins = { type: 'INSERT', ...ed.newEntityProps(), name, insertionPoint: { x: p[0], y: p[1], z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1, extrusionDirection: { x: 0, y: 0, z: 1 } };
        const insId = newId();
        ed.doc.commit(i18n.t('Blok oluştur: {name}', { name }), [...ids.map((id) => ({ id, before: structuredClone(ed.doc.items.get(id).e), after: null })), { id: insId, before: null, after: ins }]);
        ed.sel.clear(); ed.sel.add(insId); ed.selectionChanged();
        ed.finishTool(i18n.t('"{name}" bloğu oluşturuldu ({length} nesne)', { name, length: ents.length }));
      },
    };
    return t;
  },

  dimrad: (ed) => radDimTool(ed, 'rad'),
  dimdia: (ed) => radDimTool(ed, 'dia'),

  dimang: (ed) => {
    const t = {
      picking: () => !t.l1 || !t.l2,
      prompt: i18n.t('AÇISAL ÖLÇÜ — 1. çizgiyi seçin'), l1: null, l2: null,
      make(loc) {
        const seg = (o) => { const e = o.e; return [[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]]; };
        const [a1, b1] = seg(t.l1), [a2, b2] = seg(t.l2);
        const d1 = [b1[0] - a1[0], b1[1] - a1[1]], d2 = [b2[0] - a2[0], b2[1] - a2[1]];
        const den = d1[0] * d2[1] - d1[1] * d2[0];
        if (Math.abs(den) < 1e-12) return null;
        const u = ((a2[0] - a1[0]) * d2[1] - (a2[1] - a1[1]) * d2[0]) / den;
        const X = [a1[0] + d1[0] * u, a1[1] + d1[1] * u];
        // kollar: tıklanan noktaların bulunduğu taraf
        const arm = (a, b, click) => { const fa = Math.hypot(a[0] - X[0], a[1] - X[1]), fb = Math.hypot(b[0] - X[0], b[1] - X[1]); const far = fb >= fa ? b : a; const dir = [far[0] - X[0], far[1] - X[1]]; const s = (click[0] - X[0]) * dir[0] + (click[1] - X[1]) * dir[1] >= 0 ? 1 : -1; const L = Math.max(fa, fb) || 1; return { x: X[0] + (dir[0] / (Math.hypot(...dir) || 1)) * L * s, y: X[1] + (dir[1] / (Math.hypot(...dir) || 1)) * L * s }; };
        const p1 = arm(a1, b1, t.l1.p), p2 = arm(a2, b2, t.l2.p);
        return { type: 'DIMENSION', _native: true, _kind: 'ang', ...ed.newEntityProps(), ...ed.dimProps(), text: '', centerPoint: { x: X[0], y: X[1], z: 0 }, firstPoint: { ...p1, z: 0 }, arcPoint: { ...p2, z: 0 }, textPoint: { x: loc[0], y: loc[1], z: 0 } };
      },
      onPoint(p) {
        if (!t.l1 || !t.l2) {
          const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => it.e.type === 'LINE');
          if (id == null) { ed.app.message(i18n.t('Çizgi (LINE) seçin')); return; }
          const o = { id, e: ed.doc.items.get(id).e, p };
          if (!t.l1) { t.l1 = o; ed.setPrompt(i18n.t('AÇISAL ÖLÇÜ — 2. çizgiyi seçin')); return; }
          t.l2 = o; ed.setPrompt(i18n.t('AÇISAL ÖLÇÜ — Ölçü yayının konumu'));
          return;
        }
        const d = t.make(p); if (d) ed.doc.addEntities(i18n.t('Açısal ölçü'), [d]); else ed.app.message(i18n.t('Çizgiler paralel'), true);
        ed.finishTool();
      },
      preview(ctx, r, c) { if (t.l1 && t.l2) { const d = t.make(c); if (d) previewEntity(ctx, r, ed, d); } },
    };
    return t;
  },

  dimarc: (ed) => {
    const t = {
      picking: () => !t.src,
      prompt: i18n.t('YAY UZUNLUĞU ÖLÇÜSÜ — Yay seçin'), src: null,
      make(p) {
        const e = t.src, fl = e.extrusionDirection?.z < -0.5 ? -1 : 1;
        let a0 = e.startAngle, a1 = e.endAngle;
        if (fl < 0) { const s = Math.PI - a1; a1 = Math.PI - a0; a0 = s; }
        const c = { x: e.center.x * fl, y: e.center.y, z: 0 };
        return { type: 'DIMENSION', _native: true, _kind: 'arclen', ...ed.newEntityProps(), ...ed.dimProps(), text: '', centerPoint: c,
          firstPoint: { x: c.x + e.radius * Math.cos(a0), y: c.y + e.radius * Math.sin(a0), z: 0 }, arcPoint: { x: c.x + e.radius * Math.cos(a1), y: c.y + e.radius * Math.sin(a1), z: 0 }, textPoint: { x: p[0], y: p[1], z: 0 } };
      },
      onPoint(p) {
        if (!t.src) { const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => it.e.type === 'ARC'); if (id == null) { ed.app.message(i18n.t('Yay (ARC) seçin')); return; } t.src = ed.doc.items.get(id).e; ed.setPrompt(i18n.t('YAY UZUNLUĞU — Ölçü yayının konumu')); return; }
        ed.doc.addEntities(i18n.t('Yay uzunluğu ölçüsü'), [t.make(p)]); ed.finishTool();
      },
      preview(ctx, r, c) { if (t.src) previewEntity(ctx, r, ed, t.make(c)); },
    };
    return t;
  },

  donut: (ed) => {
    const st = ed.app.donut || (ed.app.donut = { din: 0, dout: +(ed.defaultTextHeight() * 2).toPrecision(2) });
    const t = {
      prompt: i18n.t('HALKA (iç {din}, dış {dout}) — Merkez noktası [İ<iç çap> / D<dış çap>] (Esc: bitir)', { din: fmt(st.din), dout: fmt(st.dout) }),
      onValue(s) { const m = s.trim().toUpperCase().match(/^([İID])\s*([\d.,]+)$/); if (!m) return false; if (m[1] === 'D') st.dout = parseVal(m[2]); else st.din = parseVal(m[2]); ed.setPrompt(i18n.t('HALKA (iç {din}, dış {dout}) — Merkez noktası', { din: fmt(st.din), dout: fmt(st.dout) })); return true; },
      onPoint(p) { if (!(st.dout > st.din)) { ed.app.message(i18n.t('Dış çap iç çaptan büyük olmalı'), true); return; } ed.doc.addEntities(i18n.t('Halka'), [donut(p[0], p[1], st.din, st.dout, ed.newEntityProps())]); },
      preview(ctx, r, c) { previewEntity(ctx, r, ed, donut(c[0], c[1], st.din, st.dout, ed.newEntityProps())); },
    };
    return t;
  },

  ucs: (ed) => {
    const t = {
      picking: () => !!t.obj,
      prompt: i18n.t('UCS — Orijin noktası veya [D=Dünya, Ö=Önceki, N=Nesne, Z<açı>=Z ekseni etrafında döndür] (2. nokta: X ekseni yönü)'), pts: [],
      base: () => t.pts[0],
      onValue(s) {
        const v = s.trim();
        if (/^[DdWw]$/.test(v)) { ed.ucsPrev = ed.ucs; ed.setUcs(null); ed.finishTool(i18n.t('UCS: Dünya')); return true; }
        if (/^[ÖöPp]$/.test(v)) { const pr = ed.ucsPrev ?? null; ed.ucsPrev = ed.ucs; ed.setUcs(pr); ed.finishTool(i18n.t('UCS: önceki')); return true; }
        if (/^[Nn]$/.test(v)) { t.obj = true; ed.setPrompt(i18n.t('UCS — Hizalanacak çizgi/polyline kenarı seçin')); return true; }
        let m;
        if ((m = v.match(/^[Zz]\s*(-?[\d.,]+)$/))) { const d = parseVal(m[1]) * Math.PI / 180; const c = ed.ucs || { o: [0, 0], a: 0 }; ed.ucsPrev = ed.ucs; ed.setUcs({ o: c.o, a: c.a + d }); ed.finishTool(`UCS: Z ${fmt(parseVal(m[1]))}°`); return true; }
        return false;
      },
      onPoint(p) {
        if (t.obj) {
          const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => ['LINE', 'LWPOLYLINE'].includes(it.e.type));
          if (id == null) { ed.app.message(i18n.t('Çizgi veya polyline seçin')); return; }
          const e = ed.doc.items.get(id).e;
          let A, B;
          if (e.type === 'LINE') { A = [e.startPoint.x, e.startPoint.y]; B = [e.endPoint.x, e.endPoint.y]; }
          else { const v = e.vertices; let bi = 0, bd = Infinity; for (let i = 0; i + 1 < v.length + ((e.flag & 1) ? 1 : 0); i++) { const a = v[i], b = v[(i + 1) % v.length]; const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy; const u = L ? Math.max(0, Math.min(1, ((p[0] - a.x) * dx + (p[1] - a.y) * dy) / L)) : 0; const d = Math.hypot(a.x + dx * u - p[0], a.y + dy * u - p[1]); if (d < bd) { bd = d; bi = i; } } A = [v[bi].x, v[bi].y]; B = [v[(bi + 1) % v.length].x, v[(bi + 1) % v.length].y]; }
          // seçilen noktaya yakın uç orijin olur
          if (Math.hypot(p[0] - B[0], p[1] - B[1]) < Math.hypot(p[0] - A[0], p[1] - A[1])) [A, B] = [B, A];
          ed.ucsPrev = ed.ucs; ed.setUcs({ o: A, a: Math.atan2(B[1] - A[1], B[0] - A[0]) });
          ed.finishTool(i18n.t('UCS: nesneye hizalandı ({deg}°)', { deg: fmt(Math.atan2(B[1] - A[1], B[0] - A[0]) * 180 / Math.PI) })); return;
        }
        if (!t.pts.length) { t.pts.push(p); ed.setPrompt(i18n.t('UCS — X ekseni üzerinde bir nokta (Enter: yalnız orijini taşı)')); return; }
        const o = t.pts[0];
        if (Math.hypot(p[0] - o[0], p[1] - o[1]) < 1e-12) return;
        ed.ucsPrev = ed.ucs; ed.setUcs({ o, a: Math.atan2(p[1] - o[1], p[0] - o[0]) });
        ed.finishTool(i18n.t('UCS: orijin {x},{y}, X açısı {deg}°', { x: fmt(o[0]), y: fmt(o[1]), deg: fmt(Math.atan2(p[1] - o[1], p[0] - o[0]) * 180 / Math.PI) }));
      },
      finish() { if (t.pts.length) { const c = ed.ucs || { a: 0 }; ed.ucsPrev = ed.ucs; ed.setUcs({ o: t.pts[0], a: c.a }); ed.finishTool(i18n.t('UCS: orijin taşındı')); } else ed.finishTool(); },
      preview(ctx, r, c) { if (t.pts.length) linePath(ctx, r, [t.pts[0], c]); },
    };
    return t;
  },

  dimord: (ed) => {
    const t = {
      prompt: i18n.t('KOORDİNAT ÖLÇÜSÜ — Özellik noktası [O=orijin, şu an {ordOrigin},{ordOrigin2}]', { ordOrigin: fmt(ed.app.ordOrigin?.[0] ?? 0), ordOrigin2: fmt(ed.app.ordOrigin?.[1] ?? 0) }), f: null, setO: false,
      base: () => t.f,
      make(p) {
        const o = ed.app.ordOrigin || [0, 0];
        const axis = Math.abs(p[0] - t.f[0]) >= Math.abs(p[1] - t.f[1]) ? 'Y' : 'X';
        return { type: 'DIMENSION', _native: true, _kind: 'ord', _axis: axis, ...ed.newEntityProps(), ...ed.dimProps(), text: '', basePoint: { x: o[0], y: o[1], z: 0 }, firstPoint: { x: t.f[0], y: t.f[1], z: 0 }, textPoint: { x: p[0], y: p[1], z: 0 } };
      },
      onValue(s) { if (/^[Oo]$/.test(s)) { t.setO = true; ed.setPrompt(i18n.t('KOORDİNAT ÖLÇÜSÜ — Yeni orijin noktası')); return true; } return false; },
      onPoint(p) {
        if (t.setO) { ed.app.ordOrigin = p; t.setO = false; ed.setPrompt(i18n.t('KOORDİNAT ÖLÇÜSÜ — Özellik noktası (orijin {x},{y})', { x: fmt(p[0]), y: fmt(p[1]) })); return; }
        if (!t.f) { t.f = p; ed.setPrompt(i18n.t('KOORDİNAT ÖLÇÜSÜ — Kılavuz ucu (yatay → Y, düşey → X değeri)')); return; }
        ed.doc.addEntities(i18n.t('Koordinat ölçüsü'), [t.make(p)]); t.f = null; ed.setPrompt(i18n.t('KOORDİNAT ÖLÇÜSÜ — Özellik noktası (Enter: bitir)'));
      },
      preview(ctx, r, c) { if (t.f) previewEntity(ctx, r, ed, t.make(c)); },
    };
    return t;
  },

  mview: (ed) => {
    const t = {
      prompt: i18n.t('GÖRÜNÜM PENCERESİ — İlk köşe'), pts: [],
      base: () => t.pts[0],
      onPoint(p) {
        if (!t.pts.length) { t.pts.push(p); ed.setPrompt(i18n.t('GÖRÜNÜM PENCERESİ — Karşı köşe')); return; }
        const a = t.pts[0];
        const vp = { type: 'VIEWPORT', viewportCenter: { x: (a[0] + p[0]) / 2, y: (a[1] + p[1]) / 2, z: 0 }, width: Math.abs(p[0] - a[0]), height: Math.abs(p[1] - a[1]), status: 2, viewportId: 0 };
        if (!(vp.width > 0 && vp.height > 0)) { ed.finishTool(); return; }
        ed.finishTool();
        ed.app.addViewport?.(vp);
      },
      preview(ctx, r, c) { if (t.pts.length) { const a = t.pts[0]; ctx.setLineDash([6, 4]); linePath(ctx, r, [a, [c[0], a[1]], c, [a[0], c[1]], a]); ctx.setLineDash([]); } },
    };
    return t;
  },
  vpscale: (ed) => ({
    picking: true,
    prompt: t('PENCERE ÖLÇEĞİ — Görünüm penceresinin içine tıklayın'),
    onPoint(p) { const vp = ed.viewportAt(p[0], p[1]); if (!vp) { ed.app.message(t('Pencere bulunamadı')); return; } ed.finishTool(); ed.app.viewportDialog?.(vp); },
  }),

  dimlin: (ed) => dimTool(ed, false),
  dimal: (ed) => dimTool(ed, true),

  // matchprop (ÖZELLİK EŞLE): src/ext/geomtools.js — Ayarlar (A) seçeneği ve pencere ile hedef seçimiyle
};

export const HATCH_PATTERNS = {
  SOLID: { label: t('Dolu (SOLID)'), lines: [] },
  ANSI31: { label: t('ANSI31 — 45° çizgi'), lines: [45] },
  ANSI37: { label: t('ANSI37 — çapraz kafes'), lines: [45, 135] },
  NET: { label: t('NET — kare kafes'), lines: [0, 90] },
  LINE: { label: t('LINE — yatay çizgi'), lines: [0] },
  ANSI32: { label: t('ANSI32 — çift 45°'), lines: [45, 45], dual: true },
};

function boundaryPath(e0) {
  const e = structuredClone(e0);
  if (e.extrusionDirection?.z < -0.5) {
    if (e.type === 'CIRCLE') e.center.x = -e.center.x;
    else for (const v of e.vertices || []) { v.x = -v.x; v.bulge = -(v.bulge || 0); }
  }
  if (e.type === 'CIRCLE') {
    const { x, y } = e.center, r = e.radius;
    return { boundaryPathTypeFlag: 3, hasBulge: true, isClosed: true, numberOfVertices: 2, vertices: [{ x: x + r, y, bulge: 1 }, { x: x - r, y, bulge: 1 }] };
  }
  const v = (e.vertices || []).filter((q) => !(q.flag & 16)).map((q) => ({ x: q.x, y: q.y, bulge: q.bulge || 0 }));
  return { boundaryPathTypeFlag: 3, hasBulge: v.some((q) => q.bulge), isClosed: true, numberOfVertices: v.length, vertices: v };
}

function makeHatch(ed, paths, { pattern, scale, angle }) {
  const def = HATCH_PATTERNS[pattern] || HATCH_PATTERNS.ANSI31;
  const d = 3.175 * scale, a0 = (angle * Math.PI) / 180;
  const lines = def.lines.map((deg, i) => {
    const a = (deg * Math.PI) / 180 + a0;
    const off = def.dual ? d * 2 : d;
    const sh = def.dual && i === 1 ? d : 0;
    return { angle: a, base: { x: -Math.sin(a) * sh, y: Math.cos(a) * sh }, offset: { x: -Math.sin(a) * off, y: Math.cos(a) * off }, numberOfDashLengths: 0, dashLengths: [] };
  });
  return {
    type: 'HATCH', ...ed.newEntityProps(), patternName: pattern, solidFill: pattern === 'SOLID' ? 1 : 0, associativity: 0,
    numberOfBoundaryPaths: paths.length, boundaryPaths: paths, hatchStyle: 0, patternType: 1, patternAngle: a0, patternScale: scale,
    numberOfDefinitionLines: lines.length, definitionLines: lines, extrusionDirection: { x: 0, y: 0, z: 1 },
  };
}

function suggestBlockName(doc) {
  let i = 1;
  while (doc.blocks.has('BLOK_' + i)) i++;
  return 'BLOK_' + i;
}

/** STRETCH: pencere içindeki uç noktaları/köşeleri taşı; tamamen içindeki veya ekleme noktası içerdeki nesneyi bütün taşı */
function stretchEntity(e, win, dx, dy) {
  const [x0, y0, x1, y1] = win;
  const areas = [win, ...(win.more || [])]; // Ü3.4: aynı nesneyi kesen öteki pencereler; Ü3.2: w.poly — kement / KÇokgen
  const inw = (p) => p && areas.some((w) => p.x >= w[0] && p.x <= w[2] && p.y >= w[1] && p.y <= w[3] && (!w.poly || inPoly(p.x, p.y, w.poly)));
  const mv = (p) => { p.x += dx; p.y += dy; };
  switch (e.type) {
    case 'LINE': if (inw(e.startPoint)) mv(e.startPoint); if (inw(e.endPoint)) mv(e.endPoint); return;
    case 'LWPOLYLINE': case 'POLYLINE2D': case 'POLYLINE3D': {
      const flip = e.extrusionDirection?.z < -0.5 ? -1 : 1;
      for (const v of e.vertices || []) if (inw({ x: v.x * flip, y: v.y })) { v.x += dx * flip; v.y += dy; }
      return;
    }
    case 'DIMENSION':
      if (e._native) { for (const k of ['subDefinitionPoint1', 'subDefinitionPoint2', 'definitionPoint']) if (inw(e[k])) mv(e[k]); return; }
      transformEntity(e, translate(dx, dy)); return;
    case 'MULTILEADER': case 'MLEADER': if (isNativeML(e)) { stretchMLeader(e, [x0, y0, x1, y1], dx, dy); return; } // d3b/annot: yalnız penceredeki köşeler
    // falls through
    default: {
      const ref = e.insertionPoint || e.center || e.startPoint || e.position;
      if (!ref || inw(ref)) transformEntity(e, translate(dx, dy));
    }
  }
}

function constraintTool(ed, type) {
  const two = ['PAR', 'PERP', 'EQ', 'CONC', 'COIN'].includes(type);
  const NAMES = { HOR: i18n.t('YATAY'), VER: i18n.t('DÜŞEY'), PAR: i18n.t('PARALEL'), PERP: i18n.t('DİK'), EQ: i18n.t('EŞİT'), COIN: i18n.t('ÇAKIŞIK'), FIX: i18n.t('SABİT'), CONC: i18n.t('EŞMERKEZLİ'), LEN: i18n.t('UZUNLUK'), RAD: i18n.t('YARIÇAP') };
  const okType = (it) => (['CONC', 'RAD'].includes(type) ? ['CIRCLE', 'ARC'].includes(it.e.type) : type === 'EQ' || type === 'FIX' || type === 'COIN' ? ['LINE', 'CIRCLE', 'ARC'].includes(it.e.type) : it.e.type === 'LINE');
  const pick = (p) => {
    const id = ed.hitTest(p[0], p[1], ed.tol(8), okType);
    if (id == null) return null;
    const e = ed.doc.items.get(id).e;
    let k = null;
    if (e.type === 'LINE') { const d0 = Math.hypot(p[0] - e.startPoint.x, p[1] - e.startPoint.y), d1 = Math.hypot(p[0] - e.endPoint.x, p[1] - e.endPoint.y), L = Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y); k = Math.min(d0, d1) < L * 0.25 ? (d0 < d1 ? 'p0' : 'p1') : null; }
    else k = 'c';
    return { id, k, e };
  };
  const t = {
    picking: true, // r6: tıklanan yer ucu mu gövdeyi mi gösteriyor — yakalama değiştirmemeli
    prompt: (type === 'COIN' ? i18n.t('{name} KISITLAMASI — 1. nesnenin ucunu seçin', { name: NAMES[type] }) : type === 'FIX' ? i18n.t('{name} KISITLAMASI — Sabitlenecek ucu veya nesneyi seçin', { name: NAMES[type] }) : two ? i18n.t('{name} KISITLAMASI — 1. nesneyi (referans) seçin', { name: NAMES[type] }) : i18n.t('{name} KISITLAMASI — Nesneyi seçin', { name: NAMES[type] })),
    a: null,
    async onPoint(p) {
      const s = pick(p);
      if (!s) { ed.app.message(i18n.t('Uygun nesne yok (çizgi; eşmerkezli/yarıçap için daire)')); return; }
      if (type === 'COIN' && !s.k) { ed.app.message(i18n.t('Çizginin ucuna yakın tıklayın')); return; }
      if (!two) {
        if (type === 'LEN' || type === 'RAD') {
          const cur = type === 'LEN' ? Math.hypot(s.e.endPoint.x - s.e.startPoint.x, s.e.endPoint.y - s.e.startPoint.y) : s.e.radius;
          ed.finishTool();
          const v = await ed.app.askNumber?.(i18n.t('{name} değeri', { name: NAMES[type] }), +cur.toFixed(4));
          if (v > 0) ed.doc.addConstraint({ type, a: { id: s.id }, value: v });
          return;
        }
        if (type === 'FIX') {
          const keys = s.e.type === 'LINE' ? (s.k ? [s.k] : ['p0', 'p1']) : ['c'];
          const value = {}; for (const k of keys) { const pp = k === 'p0' ? s.e.startPoint : k === 'p1' ? s.e.endPoint : s.e.center; value[k] = { x: pp.x, y: pp.y }; }
          ed.doc.addConstraint({ type, a: { id: s.id, k: s.k && s.e.type === 'LINE' ? s.k : undefined }, value });
        } else ed.doc.addConstraint({ type, a: { id: s.id } });
        ed.finishTool(i18n.t('{name} kısıtlaması eklendi', { name: NAMES[type] }));
        return;
      }
      if (!t.a) { t.a = s; ed.sel.clear(); ed.sel.add(s.id); ed.selectionChanged(); ed.setPrompt((type === 'COIN' ? i18n.t('{name} — 2. nesnenin ucu', { name: NAMES[type] }) : i18n.t('{name} — 2. nesne (ayarlanacak)', { name: NAMES[type] }))); return; }
      if (s.id === t.a.id && type !== 'COIN') return;
      if (type === 'COIN' && !s.k) { ed.app.message(i18n.t('Çizginin ucuna yakın tıklayın')); return; }
      ed.doc.addConstraint({ type, a: { id: t.a.id, k: t.a.k || undefined }, b: { id: s.id, k: s.k || undefined } });
      ed.sel.clear(); ed.selectionChanged();
      ed.finishTool((ed.doc.lastSolveError > 1e-6 ? i18n.t('{name} kısıtlaması eklendi — uyarı: kısıtlamalar tam sağlanamadı (çelişki olabilir)', { name: NAMES[type] }) : i18n.t('{name} kısıtlaması eklendi', { name: NAMES[type] })));
    },
  };
  return t;
}

function radDimTool(ed, kind) {
  const nm = kind === 'rad' ? i18n.t('YARIÇAP') : i18n.t('ÇAP');
  const t = {
    picking: () => !t.src,
    prompt: i18n.t('{nm} ÖLÇÜSÜ — Daire veya yay seçin', { nm }), src: null,
    make(p) {
      const e = t.src;
      const fl = e.extrusionDirection?.z < -0.5 ? -1 : 1;
      const c = { x: e.center.x * fl, y: e.center.y, z: 0 };
      return { type: 'DIMENSION', _native: true, _kind: kind, ...ed.newEntityProps(), ...ed.dimProps(), text: '', centerPoint: c, arcPoint: { x: p[0], y: p[1], z: 0 }, radius: e.radius };
    },
    onPoint(p) {
      if (!t.src) {
        const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => it.e.type === 'CIRCLE' || it.e.type === 'ARC');
        if (id == null) { ed.app.message(i18n.t('Daire veya yay seçin')); return; }
        t.src = ed.doc.items.get(id).e; ed.setPrompt(i18n.t('{nm} ÖLÇÜSÜ — Ölçü çizgisi / yazı konumu', { nm })); return;
      }
      ed.doc.addEntities(i18n.t('{name} ölçüsü', { name: nm.toLowerCase() }), [t.make(p)]); ed.finishTool();
    },
    preview(ctx, r, c) { if (t.src) previewEntity(ctx, r, ed, t.make(c)); },
  };
  return t;
}

function dimTool(ed, aligned) {
  const name = aligned ? i18n.t('HİZALI ÖLÇÜ') : i18n.t('DOĞRUSAL ÖLÇÜ');
  const t = {
    prompt: i18n.t('{name} — 1. uzatma çizgisi başlangıcı', { name }), pts: [],
    base: () => t.pts.at(-1),
    make(c) {
      const [p1, p2] = t.pts;
      let rot = 0;
      if (!aligned) {
        // UCS eksenlerine göre yatay/düşey karar (UCS yoksa dünya)
        const [q1, q2, cc] = [p1, p2, c].map((q) => ed.toU(q));
        const mx = (q1[0] + q2[0]) / 2, my = (q1[1] + q2[1]) / 2;
        const outX = cc[0] < Math.min(q1[0], q2[0]) || cc[0] > Math.max(q1[0], q2[0]);
        const outY = cc[1] < Math.min(q1[1], q2[1]) || cc[1] > Math.max(q1[1], q2[1]);
        rot = (outX && !outY ? Math.PI / 2 : !outX && outY ? 0 : Math.abs(cc[1] - my) >= Math.abs(cc[0] - mx) ? 0 : Math.PI / 2) + (ed.ucs?.a || 0);
      }
      const h = ed.app.dimTextHeight || ed.defaultTextHeight();
      return {
        type: 'DIMENSION', _native: true, ...ed.newEntityProps(), dimensionType: aligned ? 1 : 0, rotationAngle: rot,
        subDefinitionPoint1: { x: p1[0], y: p1[1], z: 0 }, subDefinitionPoint2: { x: p2[0], y: p2[1], z: 0 }, definitionPoint: { x: c[0], y: c[1], z: 0 },
        text: '', ...ed.dimProps(),
      };
    },
    onPoint(p) {
      t.pts.push(p);
      if (t.pts.length === 1) ed.setPrompt(i18n.t('{name} — 2. uzatma çizgisi başlangıcı', { name }));
      else if (t.pts.length === 2) ed.setPrompt(i18n.t('{name} — Ölçü çizgisi konumu', { name }));
      else { ed.doc.addEntities(i18n.t('Ölçü'), [t.make(p)]); t.pts = []; ed.setPrompt(i18n.t('{name} — 1. uzatma çizgisi başlangıcı (Enter: bitir)', { name })); }
    },
    preview(ctx, r, c) {
      if (t.pts.length === 1) linePath(ctx, r, [t.pts[0], c]);
      if (t.pts.length === 2) previewEntity(ctx, r, ed, t.make(c));
    },
  };
  return t;
}

function symbolTool(ed, name) {
  const sym = SYMBOLS.find((s) => s.name === name) || DYNAMIC_SYMBOLS.find((s) => s.name === name);
  if (DYNAMIC_SYMBOLS.some((s) => s.name === name)) ensureDynamicSymbol(ed.doc, name); else ensureSymbolBlock(ed.doc, name);
  let rot = 0;
  const label0 = sym?.label || name;
  const t = {
    prompt: (sym ? i18n.t('SEMBOL: {name} — Yerleştirme noktası [A=açı, şu an 0°] (Esc: bitir)', { name: label0 }) : i18n.t('BLOK: {name} — Yerleştirme noktası [A=açı, şu an 0°] (Esc: bitir)', { name: label0 })),
    ent(p) {
      const size = sym ? ed.app.symbolSize || +(ed.defaultTextHeight() * 3).toPrecision(2) : ed.app.blockScale || 1;
      const layer = ed.app.symbolAutoLayer !== false && sym ? SYMBOL_LAYERS[sym.cat] || ed.currentLayer : ed.currentLayer;
      return { type: 'INSERT', layer, ...colorProps(ed.currentColor), name, insertionPoint: { x: p[0], y: p[1], z: 0 }, xScale: size, yScale: size, zScale: size, rotation: rot, columnCount: 1, rowCount: 1, extrusionDirection: { x: 0, y: 0, z: 1 } };
    },
    onValue(s) {
      const m = s.match(/^[Aa]\s*(-?\d+(?:[.,]\d+)?)$/) || s.match(/^(-?\d+(?:\.\d+)?)$/);
      if (m) { rot = (parseVal(m[1]) * Math.PI) / 180; ed.setPrompt(i18n.t('SEMBOL: {name} — Yerleştirme noktası [A=açı, şu an {deg}°]', { name: label0, deg: fmt((rot * 180) / Math.PI, 1) })); return true; }
      return false;
    },
    onPoint(p) {
      const e = t.ent(p);
      if (!ed.doc.layers.has(e.layer)) { ed.doc.addLayer(e.layer, { 'E-PRIZ': '#ff7f00', 'E-AYDINLATMA': '#ffff00', 'E-PANO': '#ff00ff', 'E-ZAYIF-AKIM': '#00ffff', 'E-TEK-HAT': '#ffffff', 'E-TOPRAKLAMA': '#00ff00' }[e.layer] || '#ffffff'); ed.app.onLayers?.(); }
      ed.doc.addEntities(i18n.t('Sembol: {name}', { name: label0 }), [e]);
    },
    finish() { ed.finishTool(); },
    preview(ctx, r, c) { previewEntity(ctx, r, ed, t.ent(c)); },
  };
  return t;
}

function previewEntity(ctx, r, ed, e, color = 'rgba(255,176,32,.95)', width = 1.2) {
  const prims = [];
  try { tess(e, { m: [1, 0, 0, 1, 0, 0], layer: null, color: null, blocks: ed.doc.blocks, depth: 0 }, prims); } catch { return; }
  ctx.save(); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width;
  for (const p of prims) {
    if (p.t === 'pl' || p.t === 'fill') {
      const rings = p.t === 'pl' ? [p.pts] : p.rings;
      ctx.beginPath();
      for (const rg of rings) { rg.forEach((v, i) => { if (i % 2) return; const [x, y] = r.toScreen(rg[i], rg[i + 1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); if (p.closed || p.t === 'fill') ctx.closePath(); }
      p.t === 'fill' ? ctx.fill() : ctx.stroke();
    } else if (p.t === 'text') {
      const px = p.h * r.view.s; if (px < 2) continue;
      const [x, y] = r.toScreen(p.x, p.y);
      ctx.save(); ctx.translate(x, y); ctx.rotate(-p.rot); ctx.font = `${px / 0.716}px ${CAD_SANS}`; ctx.textAlign = p.ha; ctx.textBaseline = p.va; ctx.fillText(p.str, 0, 0); ctx.restore();
    }
  }
  ctx.restore();
}


/**
 * DİKDÖRTGEN köşeleri → polyline köşeleri (Yuvarla: yay, Pah: kesik köşe). q: 4 köşe (sırayla).
 * Kenar yuvarlatma/pah için çok kısaysa düz dikdörtgen çizilir (AutoCAD gibi) ve not döner.
 */
export function rectVertices(q, o = {}) {
  const L = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const w = L(q[0], q[1]), h = L(q[1], q[2]), m = Math.min(w, h);
  const plain = (note = null) => ({ vertices: q.map(([x, y]) => ({ x, y, bulge: 0 })), note });
  const r = o.fillet || 0, c1 = o.ch1 || 0, c2 = o.ch2 || 0;
  const fillet = r > 0, chamfer = !fillet && (c1 > 0 || c2 > 0);
  if (!fillet && !chamfer) return plain();
  if (!(m > 0)) return plain();
  if (fillet ? 2 * r > m + 1e-12 : c1 + c2 > m + 1e-12) return plain(fillet ? t('Dikdörtgen yuvarlatma için çok küçük; köşeler keskin çizildi') : t('Dikdörtgen pah için çok küçük; köşeler keskin çizildi'));
  const out = [];
  for (let i = 0; i < 4; i++) {
    const p = q[i], a = q[(i + 3) % 4], b = q[(i + 1) % 4];
    const la = L(p, a), lb = L(p, b);
    const da = fillet ? r : c1, db = fillet ? r : c2;
    const pa = [p[0] + ((a[0] - p[0]) * da) / la, p[1] + ((a[1] - p[1]) * da) / la];
    const pb = [p[0] + ((b[0] - p[0]) * db) / lb, p[1] + ((b[1] - p[1]) * db) / lb];
    const turn = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
    out.push({ x: pa[0], y: pa[1], bulge: fillet ? Math.sign(turn) * Math.tan(Math.PI / 8) : 0 }, { x: pb[0], y: pb[1], bulge: 0 });
  }
  return { vertices: out, note: null };
}

function previewPrims(ctx, r, ed, ids, m) {
  if (ids.length > 3000) return;
  ctx.save(); ctx.strokeStyle = 'rgba(255,176,32,.8)'; ctx.lineWidth = 1;
  const path = new Path2D();
  let budget = 200000;
  for (const id of ids) {
    const it = ed.doc.items.get(id);
    if (!it) continue;
    for (const p of it.prims) {
      const rings = p.t === 'pl' ? [p.pts] : p.t === 'fill' ? p.rings : [];
      for (const rg of rings) {
        for (let i = 0; i < rg.length && budget > 0; i += 2, budget--) {
          const [wx, wy] = apply(m, rg[i], rg[i + 1]); const [x, y] = r.toScreen(wx, wy);
          i ? path.lineTo(x, y) : path.moveTo(x, y);
        }
      }
      if (p.t === 'text') { const [wx, wy] = apply(m, p.x, p.y); const [x, y] = r.toScreen(wx, wy); path.moveTo(x, y); path.lineTo(x + Math.max(4, p.str.length * p.h * 0.6 * r.view.s), y); }
    }
  }
  ctx.stroke(path); ctx.restore();
}

/** Ü1.8: izleme ipucu (AutoCAD: "Polar: 12 < 45°", "Uç nokta: 10 < 0°", kesişimde "… < 0°, Polar: < 90°") */
function trackTip(h) {
  const part = (l, tt, withD) => {
    const a = fmt(TR.pathAngleDeg(l, tt), 2) + '°', d = withD ? `${fmt(Math.abs(tt))} ` : '';
    const who = l.src === 'polar' ? t('Polar') : l.src === 'ortho' ? t('Dik') : l.src === 'lock' ? t('Açı kilidi') : S.SNAP_NAMES[l.pt?.kind] || t('İz');
    return `${who}: ${d}< ${a}`;
  };
  if (h.object) return `${part(h.paths[0], h.t[0], true)}, ${S.SNAP_NAMES.int}`; // r6: yol ∩ nesne
  return h.kind === 'int' ? h.paths.map((l, i) => part(l, h.t[i], false)).join(', ') : part(h.paths[0], h.t[0], true);
}
function label(ctx, r, p, s) {
  const [x, y] = r.toScreen(p[0], p[1]);
  ctx.save(); ctx.font = '12px system-ui, sans-serif';
  const w = ctx.measureText(s).width + 10;
  ctx.fillStyle = 'rgba(20,20,28,.85)'; ctx.fillRect(x + 14, y + 10, w, 18);
  ctx.fillStyle = '#ffd27a'; ctx.fillText(s, x + 19, y + 23); ctx.restore();
}
function lenLabel(ctx, r, a, b, ed, pre = '') {
  if (!pre && ed.dynUi && dynShowsLenAng(dynFlags(ed, (n) => SYSVARS.get(n)))) return; // Ü1.5: DYN uzunluk/açı alanları aynı bilgiyi gösterir
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
  label(ctx, r, b, `${pre}${fmt(d)} ${ed.unitName()}  ∠${fmt(deg(Math.atan2(b[1] - a[1], b[0] - a[0])), 1)}°`);
}

// ---------------- Geometrik yardımcılar ----------------
function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  let t = L ? ((px - ax) * dx + (py - ay) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function distToPolyline(x, y, pts, closed) {
  let d = Infinity;
  if (pts.length === 2) return Math.hypot(x - pts[0], y - pts[1]);
  for (let i = 0; i + 3 < pts.length; i += 2) d = Math.min(d, distToSeg(x, y, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]));
  if (closed && pts.length >= 4) d = Math.min(d, distToSeg(x, y, pts[pts.length - 2], pts[pts.length - 1], pts[0], pts[1]));
  return d;
}
function textHit(p, x, y) {
  const c = Math.cos(-p.rot), s = Math.sin(-p.rot);
  const dx = x - p.x, dy = y - p.y;
  const u = dx * c - dy * s, v = dx * s + dy * c;
  const w = p.str.length * p.h * 0.85 * (p.wf || 1);
  const u0 = p.ha === 'center' ? -w / 2 : p.ha === 'right' ? -w : 0;
  const v0 = p.va === 'middle' ? -p.h / 2 : p.va === 'top' ? -p.h : -p.h * 0.25;
  return u >= u0 && u <= u0 + w && v >= v0 && v <= v0 + p.h * 1.25;
}

export { cleanMText, fmt };

// eklentiler için önizleme yardımcıları
export { linePath, previewEntity, previewPrims, label as drawLabel, lenLabel, stretchEntity };
export { KW as PROMPT_KEYWORDS };
