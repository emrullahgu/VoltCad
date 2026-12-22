// Nesne yakalama eklentisi: PER, TAN, NEA, APPINT, EXT, PAR (sürekli ve tek seferlik), M2P/MTP, FROM, TT ve nokta
// süzgeçleri (.X .Y .Z .XY .XZ .YZ), DSETTINGS penceresi (sekmeler + AutoSnap), Tab ile aday döngüsü,
// Shift/Ctrl+sağ tık yakalama menüsü, AutoCAD benzeri işaretler ve tutamaç mod döngüsü
// (sıcak tutamaçta Boşluk/Enter: ESNET → TAŞI → DÖNDÜR → ÖLÇEKLE → AYNALA).
// Saf geometri: src/snaps.js ve src/gripedit.js. Çekirdek kancalar (editor.js): snapFilter, snapExtra, snapOverride,
// drawSnapGlyph, inputHook, onGripClick. Bu dosya yüklenirken yalnız kayıt yapar; DOM'a çalışma anında dokunur.
import { registerCommand, registerAction, registerMenuItem, getHost } from '../ext-api.js';
import { previewEntity, previewPrims, linePath, drawLabel } from '../editor.js';
import { transformEntity } from '../document.js';
import * as S from '../snaps.js';
import { isSnapMenuClick } from '../platform.js';
import { GRIP_MODE_NAMES, nextGripMode, gripModeOf, gripModeMatrix, stretchGripEntity } from '../gripedit.js';
import { t, tn } from '../i18n.js';
import { SYSVARS } from '../sysvars.js';
import { POLAR_INCS, POLARMODE_BITS, parseAddAng, formatAddAng, MAX_ADDANG } from '../tracking.js'; // Ü1.8

// ---------------- Kayıtlar (DOM'suz) ----------------
registerCommand(['OSNAP', 'OS', 'DDOSNAP', 'NESNEYAKALAMA', 'YAKALAMA'], 'osnapdlg');
registerAction('osnapdlg', () => openSettings('osnap'));
// Ü1.7: DSETTINGS son kullanılan sekmeyle açılır (AutoCAD); OSNAP her zaman Nesne Yakalama sekmesiyle
registerCommand(['DSETTINGS', 'DS', 'SE', 'DDRMODES', 'CIZIMAYARLARI'], 'dsettingsdlg');
registerAction('dsettingsdlg', () => openSettings());
registerCommand(['-OSNAP', '-OS', '-YAKALAMA'], 'osnapcmd');
registerAction('osnapcmd', (ed) => osnapCmd(ed));
registerMenuItem({ label: t('Nesne yakalama ayarları'), kbd: 'OSNAP', run: () => openSettings('osnap') });

// ---------------- Durum ----------------
const PREF_KEY = 'voltcad.osnap';
const MASK_ALL = 0x3fff; // Ü1.7: 1024 = GCEN (geometrik merkez)
const MARKER_COLOR = '#00e676';
const st = {
  mask: S.DEFAULT_OSMODE,
  tool: null,      // durumun ait olduğu araç nesnesi (araç değişince sıfırlanır)
  ov: null,        // tek seferlik geçersiz kılma: 'per' | 'tan' | … | 'none'
  chain: null,     // {type: 'from'|'m2p', stage: 0|1, base?, p1?}
  deferred: null,  // ertelenmiş dik/teğet: {k, sh, pick, ref (araca verilen nokta dizisi — yerinde güncellenir)}
  extAcq: [],      // edinilmiş uzantı uçları (en çok 5)
  parAcq: [],      // edinilmiş paralel doğrultular (en çok 2)
  hov: [],         // görünür kesişim için son üzerinden geçilen şekiller (en çok 4)
  dwell: null,     // {key, t, done}
  msize: 5,        // Ü1.7: AutoSnap işaret boyutu (1–20; AutoCAD kaydırıcısı)
  mcolor: MARKER_COLOR, // Ü1.7: AutoSnap işaret rengi
  tab: 'osnap',    // Ü1.7: DSETTINGS son sekme
};
const clampInt = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : d);
function loadPrefs(ed) {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    if (Number.isInteger(p.mask)) st.mask = p.mask & MASK_ALL;
    if (p.msize != null) st.msize = clampInt(p.msize, 1, 20, 5);
    if (typeof p.mcolor === 'string' && /^#[0-9a-f]{6}$/i.test(p.mcolor)) st.mcolor = p.mcolor;
    if (typeof p.tab === 'string') st.tab = p.tab;
    if (ed) {
      if (p.aperture != null) ed.aperture = clampInt(p.aperture, 1, 50, 10);
      if (Number.isInteger(p.autosnap)) ed.autosnapBits = p.autosnap & 39;
      if (p.apbox != null) ed.apbox = !!p.apbox;
    }
  } catch { /* yok say */ }
}
function savePrefs(ed = getHost()?.editor) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify({
      mask: st.mask, msize: st.msize, mcolor: st.mcolor, tab: st.tab,
      ...(ed ? { aperture: ed.aperture ?? 10, autosnap: (ed.autosnapBits ?? 39) & 39, apbox: !!ed.apbox } : {}),
    }));
  } catch { /* yok say */ }
}

const shKey = (sh) => (sh.t === 'seg' ? `s${sh.a}|${sh.b}|${sh.inf}` : sh.t === 'arc' ? `a${sh.c}|${sh.r}|${sh.a0}|${sh.a1}` : `e${sh.c}|${sh.m}|${sh.ratio}|${sh.u0}`);

function setOv(ed, k) { st.ov = k; ed.snapOverride = k; }
function reset(ed) {
  setOv(ed, null);
  st.chain = null; st.deferred = null; st.extAcq = []; st.parAcq = []; st.hov = []; st.dwell = null;
}
function sync(ed) { if (ed.tool !== st.tool) { reset(ed); st.tool = ed.tool; } }
function activeKinds() { return st.ov ? new Set(st.ov === 'none' ? [] : [st.ov]) : S.maskKinds(st.mask); }

// ---------------- Başlatma ----------------
let tries = 0;
function init() {
  const H = getHost();
  if (!H || !H.app || !H.editor || !document.getElementById('canvasWrap')) { if (++tries < 400) setTimeout(init, 25); return; }
  const ed = H.editor;
  loadPrefs(ed);
  injectStyle();
  Object.defineProperty(ed, 'osmode', { configurable: true, get: () => st.mask, set: (v) => { st.mask = (Number(v) | 0) & MASK_ALL; savePrefs(ed); } });
  ed.snapFilter = (k) => (st.ov ? st.ov === k : !!(st.mask & (S.OSMODE_BITS[k] || 0)));
  ed.snapExtra = (x, y, tol, best, bd, cands) => snapExtra(ed, x, y, tol, best, bd, cands);
  ed.drawSnapGlyph = (ctx, r, s) => drawGlyph(ctx, r, s, ed);
  // Ü1.7: APERTURE / APBOX / AUTOSNAP (SETVAR ya da ad yazma) değişince bu eklentinin tercihleri de saklanır
  const prevDraft = H.app.onDraftingChange;
  H.app.onDraftingChange = (...a) => { prevDraft?.(...a); savePrefs(ed); };
  ed.inputHook = (s) => inputHook(ed, s);
  H.app.openDraftingSettings = (tab) => openSettings(tab); // Ü1.8: durum düğmesi sağ tık menüsü
  ed.onGripClick = (g) => startGripMode(H, g);
  // durum çubuğu + ertelenmiş noktanın canlı çözümü
  const prevCur = H.app.onCursor;
  H.app.onCursor = (c, snap) => {
    prevCur?.(c, snap);
    if (snap && (S.EXTRA_KINDS.includes(snap.k) || snap.k === 'gcen')) { const el = document.getElementById('stSnap'); if (el) el.textContent = S.SNAP_NAMES[snap.k] + (snap.deferred ? t(' (ertelenmiş)') : ''); }
    liveDeferred(ed);
  };
  const prevTool = H.app.onTool;
  H.app.onTool = (...a) => { prevTool?.(...a); sync(ed); hideMenu(); };
  // kaplama: edinilmiş noktalar, FROM / M2P işaretleri
  const prevOv = H.renderer.overlay;
  H.renderer.overlay = (ctx, r) => { prevOv?.(ctx, r); drawExtras(ctx, r, ed); drawApBox(ctx, ed); };
  // Shift/Ctrl + sağ tık: yakalama menüsü (editor.js sağ tık = Enter'dan önce yakalanır)
  const wrap = document.getElementById('canvasWrap');
  wrap.addEventListener('pointerdown', (e) => {
    if (!isSnapMenuClick(e) || e.target !== ed.canvas) return; // macOS: Shift+sağ tık / Shift+Ctrl+tık
    if (!ed.tool?.onPoint) return;
    e.preventDefault(); e.stopPropagation();
    showMenu(H, e);
  }, true);
  document.addEventListener('pointerdown', (e) => { if (menu.el && !menu.el.contains(e.target)) hideMenu(); }, true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideMenu(); }, true);
  // Ü1.7: Tab — imleç altındaki yakalama adayları arasında dolaşır (Shift+Tab geri); aday yoksa Tab olağan işini yapar
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey || document.getElementById('dlg')?.open) return;
    if (!ed.tool || !ed.cursorScreen || (ed.snapCands?.length || 0) < 2) return;
    const a = document.activeElement;
    const typingEl = a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable);
    if (typingEl && !(a.id === 'cmdInput' && !a.value)) return;
    if (!ed.cycleSnap(e.shiftKey ? -1 : 1)) return;
    e.preventDefault(); e.stopPropagation();
  }, true);
  // OSNAP düğmesi: sağ tık → ayarlar
  document.addEventListener('contextmenu', (e) => {
    if (!e.target.closest?.('[data-toggle="osnap"]')) return;
    e.preventDefault(); openSettings('osnap');
  });
  const b = document.querySelector('[data-toggle="osnap"]');
  if (b) b.title = t('Nesne yakalama (F3) — sağ tık: yakalama türleri (OSNAP)');
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') setTimeout(init, 0);

// ---------------- Yakalama hesabı ----------------
function baseOf(ed) {
  if (ed.tool) return ed.tool.base?.() ?? null;
  return ed.drag?.kind === 'grip' ? ed.drag.grip.origin : null;
}

/** Ü1.7: imleç çevresindeki kesin şekiller — çekirdekte (editor.snapShapes; blok içi geometri dahil, TAN/PER/NEA blokta da) */
function nearShapes(ed, x, y, tol) { return ed.snapShapes(x, y, tol); }

function snapExtra(ed, x, y, tol, best, bd, all) {
  sync(ed);
  const kinds = activeKinds();
  if (!S.EXTRA_KINDS.some((k) => kinds.has(k))) { st.dwell = null; return best; }
  const base = baseOf(ed);
  const near = nearShapes(ed, x, y, tol);
  if (kinds.has('ext') || (kinds.has('par') && base)) acquire(ed, near, x, y, tol, kinds.has('ext'), kinds.has('par') && !!base);
  if (kinds.has('app') && near.length) {
    const s = near[0].sh, k = shKey(s);
    st.hov = [s, ...st.hov.filter((h) => shKey(h) !== k)].slice(0, 4);
  }
  const cands = S.collectSnaps({
    x, y, tol, kinds, near, base, override: !!st.ov,
    deferred: st.deferred && !st.chain ? st.deferred : null, extAcq: st.extAcq, parAcq: st.parAcq, hov: st.hov,
  });
  if (all) for (const c of cands) all.push(c); // Tab döngüsü
  return S.bestOf(cands, bd) || best;
}

/** Uç noktada bekleme → uzantı edinimi; doğru parçasında bekleme → paralel doğrultu (≈0,3 sn, AutoCAD gibi) */
function acquire(ed, near, x, y, tol, ext, par) {
  const q = [x, y];
  let key = null, make = null;
  if (ext) {
    for (const { sh } of near) {
      const ends = S.endpointsOf(sh);
      for (let i = 0; i < ends.length && !key; i++) {
        if (Math.hypot(ends[i][0] - x, ends[i][1] - y) > tol) continue;
        const a = S.extAcqOf(sh, i); // ışın/sonsuz doğru ve elipste null
        if (a) { key = `e${a.p}|${a.t}|${a.d || a.c}`; make = () => toggleExt(a); }
      }
      if (key) break;
    }
  }
  if (!key && par) {
    const n = near.find((v) => v.sh.t === 'seg' && v.d <= tol * 0.7 && S.endpointsOf(v.sh).every((p) => Math.hypot(p[0] - x, p[1] - y) > tol));
    const d = n && S.dirOf(n.sh);
    if (d) { key = `p${shKey(n.sh)}`; make = () => { st.parAcq = [{ d, at: [...q] }, ...st.parAcq.filter((a) => Math.abs(a.d[0] * d[1] - a.d[1] * d[0]) > 1e-9)].slice(0, 2); }; }
  }
  if (!key) { st.dwell = null; return; }
  const now = performance.now();
  if (st.dwell?.key !== key) {
    st.dwell = { key, t: now, done: false };
    setTimeout(() => { // imleç durursa da edinilsin
      if (st.dwell?.key === key && !st.dwell.done && ed.cursorScreen && (ed.tool || ed.drag?.kind === 'grip')) {
        ed.updateCursor(...ed.cursorScreen); ed.app.onCursor?.(ed.cursor, ed.snap); ed.r.requestOverlay();
      }
    }, 330);
    return;
  }
  if (!st.dwell.done && now - st.dwell.t > 300) { st.dwell.done = true; make(); }
}
function toggleExt(a) {
  const same = (b) => Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]) < 1e-9 && b.t === a.t;
  if (st.extAcq.some(same)) st.extAcq = st.extAcq.filter((b) => !same(b)); // yeniden bekleme: edinimi kaldırır (AutoCAD)
  else st.extAcq = [...st.extAcq, a].slice(-5);
}

function liveDeferred(ed) {
  const d = st.deferred;
  if (!d || st.tool !== ed.tool || st.chain) return;
  const p = ed.snap?.pair || S.resolveDeferred(d, ed.cursor);
  d.ref[0] = p[0]; d.ref[1] = p[1];
}

// ---------------- Araç noktası sarmalayıcısı (geçersiz kılma, FROM, M2P, ertelenmiş) ----------------
function hookTool(ed, tt) {
  if (!tt?.onPoint || tt.__osnap) return;
  const op = tt.onPoint, ob = tt.base;
  tt.__osnap = true;
  tt.onPoint = function (p, e) { return onToolPoint(ed, tt, op, p, e); };
  tt.base = function () { if (st.tool === tt && st.chain?.type === 'from' && st.chain.stage === 1) return st.chain.base; return ob ? ob.call(tt) : undefined; };
}

function onToolPoint(ed, tt, op, p, e) {
  if (st.tool !== tt || !p) return op.call(tt, p, e);
  const sp = ed.snap; // mıknatıs kapalıyken tıklanan nokta imleç değil yakalanan noktadır (editor.point)
  const picked = (p[0] === ed.cursor[0] && p[1] === ed.cursor[1]) || (!!sp && p[0] === sp.x && p[1] === sp.y);
  const snap = picked && sp && sp.x === p[0] && sp.y === p[1] ? sp : null;
  let newDeferred = false;
  if (st.ov) {
    const ov = st.ov;
    setOv(ed, null);
    if (picked && ov !== 'none' && snap?.k !== ov) {
      ed.app.message(t('{v} noktası bulunamadı — geçersiz nokta', { v: S.SNAP_NAMES[ov] }), true);
      ed.app.prompt(st.chain ? chainPrompt(tt) : tt.prompt);
      return undefined;
    }
    if (snap?.deferred && !st.chain) { st.deferred = { k: snap.k, sh: snap.def, pick: [p[0], p[1]], ref: p }; newDeferred = true; }
  }
  if (st.chain) {
    const c = st.chain;
    if (c.type === 'tt') { // Ü1.7: geçici iz noktası — araca nokta verilmez, OTRACK hizası için edinilir
      st.chain = null;
      ed.tracks = [...(ed.tracks || []).filter((q) => !(q.tmp && q.x === p[0] && q.y === p[1])), { k: `tt${p[0]},${p[1]}`, x: p[0], y: p[1], tmp: true }];
      ed.app.prompt(tt.prompt);
      ed.app.message(t('Geçici iz noktası edinildi — yatay/düşey hizada ilerleyin'));
      ed.r.request();
      return undefined;
    }
    if (c.type === 'filter') { // Ü1.7: .X/.Y/… — koordinatlar ayrı noktalardan toplanır
      c.acc = S.filterTake(c.acc, c.f || S.filterNeed(c.acc).toLowerCase(), p);
      c.f = null;
      if (S.filterNeed(c.acc)) { ed.app.prompt(chainPrompt(tt)); ed.r.request(); return undefined; }
      st.chain = null;
      p = S.filterPoint(c.acc);
    } else if (c.type === 'from') {
      if (c.stage === 0) { c.base = [p[0], p[1]]; c.stage = 1; ed.app.prompt(chainPrompt(tt)); ed.r.request(); return undefined; }
      st.chain = null;
    } else {
      if (c.stage === 0) { c.p1 = [p[0], p[1]]; c.stage = 1; ed.app.prompt(chainPrompt(tt)); ed.r.request(); return undefined; }
      st.chain = null;
      const m = S.midBetween(c.p1, p);
      p = [m[0], m[1]];
    }
  }
  if (st.deferred && !newDeferred) {
    const d = st.deferred;
    st.deferred = null;
    const a = snap?.pair || S.resolveDeferred(d, p);
    d.ref[0] = a[0]; d.ref[1] = a[1];
  }
  ed.app.prompt(tt.prompt);
  // TT geçici iz noktası yalnız sonraki nokta içindir (AutoCAD): araca nokta verilince silinir
  if (ed.tracks?.some((q) => q.tmp)) ed.tracks = ed.tracks.filter((q) => !q.tmp);
  const r = op.call(tt, p, e);
  if (newDeferred && st.tool === ed.tool) ed.app.message(t('Ertelenmiş {v} — sonraki noktayla çözülecek', { v: S.SNAP_NAMES[st.deferred.k].toLowerCase() }));
  return r;
}

function chainPrompt(tt) {
  const c = st.chain;
  if (!c) return tt.prompt;
  if (c.type === 'tt') return t('TT — Geçici OTRACK noktasını belirtin:');
  if (c.type === 'filter') return c.f ? t('{f} — şu noktanın ({prompt}):', { f: '.' + c.f.toUpperCase(), prompt: tt.prompt }) : t('({need} gerekli):', { need: S.filterNeed(c.acc) });
  if (c.type === 'from') return c.stage === 0 ? t('FROM — Baz noktası ({prompt})', { prompt: tt.prompt }) : t('FROM — <Öteleme>: @dx,dy veya @uzunluk<açı yazın ya da nokta seçin');
  return c.stage === 0 ? t('M2P — Orta noktanın ilk noktası ({prompt})', { prompt: tt.prompt }) : t('M2P — Orta noktanın ikinci noktası');
}

function startOverride(ed, o) {
  sync(ed);
  const tt = ed.tool;
  if (!tt?.onPoint) return false;
  hookTool(ed, tt);
  if (o.filter) {
    if (st.chain && st.chain.type !== 'filter') { ed.app.message(t('Nokta süzgeci FROM, M2P ya da TT sürerken kullanılamaz'), true); return true; }
    if (st.chain) st.chain.f = o.filter; else st.chain = { type: 'filter', f: o.filter, acc: {} };
    setOv(ed, null); ed.app.prompt(chainPrompt(tt));
  } else if (o.chain) { st.chain = { type: o.chain, stage: 0 }; setOv(ed, null); ed.app.prompt(chainPrompt(tt)); }
  else {
    setOv(ed, o.none ? 'none' : o.kind);
    ed.app.prompt(`[${o.none ? t('NONE — yakalama yok') : `${S.SNAP_ABBR[o.kind]} — ${S.SNAP_NAMES[o.kind]}`}] ${st.chain ? chainPrompt(tt) : tt.prompt}`);
  }
  if (ed.cursorScreen) { ed.updateCursor(...ed.cursorScreen); ed.app.onCursor?.(ed.cursor, ed.snap); }
  ed.r.requestOverlay();
  return true;
}

function inputHook(ed, s) {
  if (!ed.tool?.onPoint) return false;
  const o = S.parseOverride(s);
  if (!o) return false;
  return startOverride(ed, o);
}

// ---------------- Çizim ----------------
const GREEN = '#00e676';
function drawGlyph(ctx, r, s, ed) {
  const bits = ed?.autosnapBits ?? 39; // AUTOSNAP: 1 işaret, 2 ipucu
  const [x, y] = r.toScreen(s.x, s.y);
  ctx.save();
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(0,230,118,.75)'; ctx.setLineDash([3, 4]);
  if (s.k === 'ext') {
    for (const f of [s.from, s.from2]) {
      if (!f) continue;
      const [fx, fy] = r.toScreen(f[0], f[1]);
      ctx.beginPath();
      if (s.arc && f === s.from) {
        const [cx, cy] = r.toScreen(s.arc.c[0], s.arc.c[1]), R = s.arc.r * r.view.s;
        const a1 = Math.atan2(f[1] - s.arc.c[1], f[0] - s.arc.c[0]), a2 = Math.atan2(s.y - s.arc.c[1], s.x - s.arc.c[0]);
        let dA = a2 - a1; while (dA > Math.PI) dA -= 2 * Math.PI; while (dA <= -Math.PI) dA += 2 * Math.PI;
        ctx.arc(cx, cy, R, -a1, -a2, dA > 0);
      } else { ctx.moveTo(fx, fy); ctx.lineTo(x, y); }
      ctx.stroke();
    }
  }
  if (s.k === 'par' && s.from) {
    const [bx, by] = r.toScreen(s.from[0], s.from[1]);
    const ex = x + (x - bx) * 0.15, ey = y + (y - by) * 0.15;
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(ex, ey); ctx.stroke();
  }
  ctx.setLineDash([]);
  const gs = st.msize + 1; // AutoSnap işaret boyutu (varsayılan 5 → 6 piksel yarı boy)
  if (bits & 1) {
    ctx.strokeStyle = st.mcolor; ctx.lineWidth = 2; ctx.beginPath(); S.glyphPath(ctx, s.k, x, y, gs); ctx.stroke();
    if (s.deferred) { ctx.fillStyle = st.mcolor; ctx.font = 'bold 12px system-ui, sans-serif'; ctx.fillText('…', x + gs + 2, y - 4); }
  }
  // ipucu (AutoCAD yakalama ipucu) — sol altta: uzunluk etiketi (sağ alt) ve DYN kutusuyla (sağ üst) çakışmaz
  if (bits & 2) {
    const n = ed?.snapCands?.length || 0;
    const txt = (S.SNAP_NAMES[s.k] || s.k) + (s.deferred ? t(' (ertelenmiş)') : '') + (n > 1 && ed?.snapCycle ? ` (${(ed.snapCycle.n % n) + 1}/${n})` : '');
    ctx.font = '11px system-ui, sans-serif';
    const w = ctx.measureText(txt).width + 8, tx = Math.max(2, x - w - 4 - gs);
    ctx.fillStyle = 'rgba(20,24,30,.82)'; ctx.fillRect(tx, y + gs + 4, w, 16);
    ctx.fillStyle = '#c8f7dc'; ctx.fillText(txt, tx + 4, y + gs + 16);
  }
  ctx.restore();
  return true;
}

/** Ü1.7: APBOX — imleçte yakalama açıklığı kutusu (APERTURE piksel) */
function drawApBox(ctx, ed) {
  if (!ed.apbox || !ed.tool || !ed.cursorScreen || !(ed.osnap || ed.snapOverride)) return;
  const [x, y] = ed.cursorScreen, a = ed.aperture || 10;
  ctx.save(); ctx.strokeStyle = 'rgba(230,230,230,.85)'; ctx.lineWidth = 1;
  ctx.strokeRect(Math.round(x - a) + 0.5, Math.round(y - a) + 0.5, 2 * a, 2 * a);
  ctx.restore();
}

function drawExtras(ctx, r, ed) {
  if (!ed.tool || st.tool !== ed.tool) return;
  ctx.save();
  ctx.strokeStyle = GREEN; ctx.fillStyle = GREEN; ctx.lineWidth = 1.5; ctx.font = '11px system-ui, sans-serif';
  for (const a of st.extAcq) { // edinilmiş uzantı: küçük artı
    const [x, y] = r.toScreen(a.p[0], a.p[1]);
    ctx.beginPath(); ctx.moveTo(x - 4, y); ctx.lineTo(x + 4, y); ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4); ctx.stroke();
  }
  for (const a of st.parAcq) { const [x, y] = r.toScreen(a.at[0], a.at[1]); ctx.beginPath(); S.glyphPath(ctx, 'par', x, y, 4); ctx.stroke(); }
  const c = st.chain;
  if (c?.type === 'from' && c.stage === 1) {
    const [x, y] = r.toScreen(c.base[0], c.base[1]);
    ctx.beginPath(); ctx.moveTo(x - 5, y - 5); ctx.lineTo(x + 5, y + 5); ctx.moveTo(x - 5, y + 5); ctx.lineTo(x + 5, y - 5); ctx.stroke();
    ctx.fillText('FROM', x + 7, y - 7);
    if (ed.cursorScreen) { ctx.setLineDash([3, 4]); linePath(ctx, r, [c.base, ed.cursor]); ctx.setLineDash([]); }
  }
  if (c?.type === 'm2p' && c.stage === 1) {
    const [x, y] = r.toScreen(c.p1[0], c.p1[1]);
    ctx.beginPath(); ctx.rect(x - 4, y - 4, 8, 8); ctx.stroke();
    if (ed.cursorScreen) {
      const m = S.midBetween(c.p1, ed.cursor), [mx, my] = r.toScreen(m[0], m[1]);
      ctx.setLineDash([3, 4]); linePath(ctx, r, [c.p1, ed.cursor]); ctx.setLineDash([]);
      ctx.beginPath(); S.glyphPath(ctx, 'mid', mx, my, 5); ctx.stroke();
      ctx.fillText('M2P', mx + 8, my - 6);
    }
  }
  if (st.deferred) { const [x, y] = r.toScreen(st.deferred.ref[0], st.deferred.ref[1]); ctx.beginPath(); S.glyphPath(ctx, st.deferred.k, x, y, 5); ctx.stroke(); ctx.fillText('…', x + 7, y - 6); }
  if (c?.type === 'filter') { // Ü1.7: alınmış koordinat kılavuzu (.X → düşey, .Y → yatay çizgi)
    ctx.setLineDash([2, 5]); ctx.strokeStyle = 'rgba(0,230,118,.6)';
    if (c.acc.x !== undefined) { const [x] = r.toScreen(c.acc.x, 0); ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, r.H || 1e4); ctx.stroke(); }
    if (c.acc.y !== undefined) { const [, y] = r.toScreen(0, c.acc.y); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(r.W || 1e4, y); ctx.stroke(); }
    ctx.setLineDash([]);
    if (ed.cursorScreen) ctx.fillText(c.f ? '.' + c.f.toUpperCase() : `(${S.filterNeed(c.acc)})`, ed.cursorScreen[0] + 12, ed.cursorScreen[1] - 10);
  }
  ctx.restore();
}

// ---------------- Stil ----------------
function injectStyle() {
  if (document.getElementById('vc-osnap-css')) return;
  const css = `
.vc-osm { position: absolute; z-index: 28; display: flex; flex-direction: column; min-width: 210px; max-height: calc(100% - 8px); overflow: auto; background: var(--bg2); border: 1px solid var(--line); border-radius: 6px; padding: 3px; box-shadow: 0 6px 18px rgba(0,0,0,.45); }
.vc-osm button { display: flex; align-items: center; gap: 8px; text-align: left; border: 0; background: none; padding: 4px 10px 4px 6px; border-radius: 4px; cursor: pointer; white-space: nowrap; color: inherit; font: inherit; }
.vc-osm button:hover { background: var(--bg3); }
.vc-osm button kbd { margin-left: auto; color: var(--muted); font-size: 11px; font-family: var(--font-mono); }
.vc-osm hr { border: 0; border-top: 1px solid var(--line); margin: 3px 4px; }
.vc-osm canvas, .vc-osn-grid canvas { width: 18px; height: 18px; flex: none; }
.vc-osn-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 16px; margin: 10px 0; }
.vc-osn-col { display: flex; flex-direction: column; gap: 4px; }
.vc-osn-grid label, .vc-osn-on { display: flex; align-items: center; gap: 8px; cursor: pointer; margin: 4px 0; }
.vc-osn-grid input, .vc-osn-on input { width: auto; }
.vc-osn-two { display: flex; gap: 24px; flex-wrap: wrap; }
.vc-osn-row { display: flex; align-items: center; gap: 10px; margin: 8px 0; }
.vc-osn-row input[type=range] { flex: 1; min-width: 120px; }
.vc-osn-row input[type=color] { width: 48px; height: 24px; padding: 0; }
.vc-osn-sel { justify-content: flex-start; }
.vc-ds-tabs { display: flex; flex-wrap: wrap; gap: 2px; border-bottom: 1px solid var(--line); margin: 6px 0 8px; }
.vc-ds-tab { border: 1px solid transparent; border-bottom: 0; background: none; color: inherit; font: inherit; padding: 5px 10px; border-radius: 5px 5px 0 0; cursor: pointer; }
.vc-ds-tab.on { border-color: var(--line); background: var(--bg3); }
.vc-osm-flt { display: flex; align-items: center; gap: 4px; padding: 2px 6px; }
.vc-osm-flt button { padding: 2px 6px; font-family: var(--font-mono); font-size: 11px; }
.vc-osn-grid code { margin-left: auto; color: var(--muted); font-size: 11px; }
@media (max-width: 600px) { .vc-osn-grid { grid-template-columns: 1fr; } }
`;
  document.head.append(Object.assign(document.createElement('style'), { id: 'vc-osnap-css', textContent: css }));
}

function glyphCanvas(k) {
  const c = document.createElement('canvas');
  const dpr = window.devicePixelRatio || 1;
  c.width = 18 * dpr; c.height = 18 * dpr;
  const ctx = c.getContext('2d');
  if (ctx) { ctx.scale(dpr, dpr); ctx.strokeStyle = '#1fbf6a'; ctx.lineWidth = 1.6; ctx.beginPath(); S.glyphPath(ctx, k, 9, 9, 5.5); ctx.stroke(); }
  return c;
}

// ---------------- Shift+sağ tık menüsü ----------------
const menu = { el: null };
// AutoCAD "Object Snap" kısayol menüsü sırası (Ü1.7: TT, nokta süzgeçleri ve GCEN eklendi)
const MENU_ITEMS = [
  ['tt', t('Geçici iz noktası'), 'TT'], ['from', t('Bazdan'), 'FROM'], ['m2p', t('İki nokta ortası'), 'M2P'], 'filters', '-',
  ['end'], ['mid'], ['int'], ['app'], ['ext'], '-', ['center'], ['gcen'], ['quad'], ['tan'], '-', ['per'], ['par'], ['node'], ['ins'], ['nea'], '-',
  ['none', t('Yok'), 'NONE'], '-', ['settings', t('Nesne yakalama ayarları…'), 'OSNAP'],
];
const FILTER_KEYS = ['x', 'y', 'z', 'xy', 'xz', 'yz'];
function showMenu(H, ev) {
  const ed = H.editor, { h } = H;
  if (!menu.el) { menu.el = h('div', { class: 'vc-osm hidden', role: 'menu' }); document.getElementById('canvasWrap').append(menu.el); menu.el.addEventListener('contextmenu', (e) => e.preventDefault()); }
  const run = (id) => {
    hideMenu();
    if (id === 'settings') openSettings('osnap');
    else if (id === 'from' || id === 'm2p' || id === 'tt') startOverride(ed, { chain: id });
    else if (id.startsWith('f:')) startOverride(ed, { filter: id.slice(2) });
    else if (id === 'none') startOverride(ed, { none: true });
    else startOverride(ed, { kind: id });
    ed.canvas.focus();
  };
  menu.el.replaceChildren(...MENU_ITEMS.map((it) => {
    if (it === '-') return h('hr', {});
    if (it === 'filters') { // AutoCAD "Point Filters" alt menüsü: tek satırda
      return h('div', { class: 'vc-osm-flt', role: 'group', title: t('Nokta süzgeçleri: koordinatları ayrı noktalardan alır') },
        h('span', { style: 'width:18px;display:inline-block' }), h('span', {}, t('Süzgeç')),
        ...FILTER_KEYS.map((k) => h('button', { type: 'button', role: 'menuitem', onclick: (e) => { e.stopPropagation(); run('f:' + k); } }, '.' + k.toUpperCase())));
    }
    const [id, label, abbr] = it;
    const icon = S.OSMODE_BITS[id] ? glyphCanvas(id) : h('span', { style: 'width:18px;display:inline-block' });
    return h('button', { type: 'button', role: 'menuitem', onclick: (e) => { e.stopPropagation(); run(id); } }, icon, label || S.SNAP_NAMES[id], h('kbd', {}, abbr || S.SNAP_ABBR[id]));
  }));
  menu.el.classList.remove('hidden');
  const wrap = document.getElementById('canvasWrap'), wr = wrap.getBoundingClientRect();
  let x = ev.clientX - wr.left + 4, y = ev.clientY - wr.top + 4;
  const w = menu.el.offsetWidth, hh = menu.el.offsetHeight;
  if (x + w > wrap.clientWidth - 4) x = Math.max(4, x - w - 8);
  if (y + hh > wrap.clientHeight - 4) y = Math.max(4, wrap.clientHeight - hh - 4);
  menu.el.style.left = x + 'px'; menu.el.style.top = y + 'px';
}
function hideMenu() { menu.el?.classList.add('hidden'); }

// ---------------- DSETTINGS / OSNAP ayarları ----------------
/** Çizim yardımcısını durum düğmesiyle aç/kapat (main.js: durum + tercih kaydı); düğme yoksa doğrudan */
const AIDS = {
  osnap: { get: (H) => !!H.editor.osnap, set: (H, v) => { H.editor.osnap = v; } },
  otrack: { get: (H) => !!H.editor.otrack, set: (H, v) => { H.editor.otrack = v; } },
  polar: { get: (H) => !!H.editor.polar, set: (H, v) => { H.editor.polar = v; if (v) H.editor.ortho = false; } },
  dyn: { get: (H) => !!H.editor.dyn, set: (H, v) => { H.editor.dyn = v; } },
  grid: { get: (H) => !!H.renderer?.showGrid, set: (H, v) => { if (H.renderer) { H.renderer.showGrid = v; H.renderer.request?.(); } } }, // Ü1.8: F7 yalnız görüntü
  snap: { get: (H) => !!H.editor.snapMode, set: (H, v) => { H.editor.snapMode = v; } }, // Ü1.8: F9
};
function setAid(H, k, v) {
  const a = AIDS[k];
  if (a.get(H) === !!v) return;
  const btn = document.querySelector(`[data-toggle="${k}"]`);
  if (btn) btn.click();
  if (a.get(H) !== !!v) { a.set(H, !!v); H.app.onDraftingChange?.(); }
}
function setOsnapOn(H, v) { setAid(H, 'osnap', v); }

// AutoCAD DSETTINGS › Nesne Yakalama sekmesindeki iki sütun
const OSNAP_COLS = [['end', 'mid', 'center', 'gcen', 'node', 'quad', 'int', 'ext'], ['ins', 'per', 'tan', 'nea', 'app', 'par']];
const DS_TABS = [['snap', t('Yakalama ve Izgara')], ['polar', t('Kutupsal İzleme')], ['osnap', t('Nesne Yakalama')], ['dyn', t('Dinamik Giriş')], ['autosnap', t('AutoSnap')]];

/** DSETTINGS penceresi (AutoCAD sekmeleri) — tab: açılacak sekme (yoksa son kullanılan) */
function openSettings(tab) {
  const H = getHost();
  if (!H) return;
  const ed = H.editor, { h } = H;
  const cur = DS_TABS.some(([k]) => k === tab) ? tab : DS_TABS.some(([k]) => k === st.tab) ? st.tab : 'osnap';
  H.openDlg((f, resolve, close) => {
    const cb = (checked, label, title) => { const i = h('input', { type: 'checkbox', checked: !!checked }); return [i, h('label', { class: 'vc-osn-on', title: title || '' }, i, label)]; };
    const numIn = (v, title) => h('input', { type: 'text', inputmode: 'decimal', size: '8', value: String(+(+v).toFixed(6)).replace('.', ','), title: title || '' });
    const radio = (name, checked, label, title) => { const i = h('input', { type: 'radio', name, checked: !!checked }); return [i, h('label', { class: 'vc-osn-on', title: title || '' }, i, label)]; };
    // --- Yakalama ve Izgara (Ü1.8: F9 yakalama F7 ızgara görüntüsünden ayrı)
    const [gridOn, gridRow] = cb(AIDS.grid.get(H), t('Izgara açık (F7)'), 'GRIDMODE');
    const [snapOn, snapRow] = cb(AIDS.snap.get(H), t('Yakalama açık (F9)'), 'SNAPMODE');
    const su = ed.snapUnit || [10, 10], gu = H.renderer?.gridUnit || [10, 10];
    const snapX = numIn(su[0], 'SNAPUNIT X'), snapY = numIn(su[1], 'SNAPUNIT Y');
    const gridX = numIn(gu[0], 'GRIDUNIT X'), gridY = numIn(gu[1], 'GRIDUNIT Y');
    const pdist = numIn(ed.polarDist || 0, 'POLARDIST');
    const [, stGridRow] = radio('vc-snaptype', ed.snapType !== 1, t('Izgara yakalaması (dikdörtgen)'), 'SNAPTYPE 0');
    const [stPolar, stPolarRow] = radio('vc-snaptype', ed.snapType === 1, t('Polar yakalama (PolarSnap)'), 'SNAPTYPE 1');
    // --- Kutupsal izleme (Ü1.8: POLARANG listesi/yazma, POLARADDANG, POLARMODE)
    const [polarOn, polarRow] = cb(AIDS.polar.get(H), t('Kutupsal izleme açık (F10)'));
    const inc = ed.polarInc || 90;
    const incSel = h('input', { type: 'text', inputmode: 'decimal', size: '6', list: 'vc-polar-incs', value: String(inc).replace('.', ','), title: 'POLARANG' });
    const incList = h('datalist', { id: 'vc-polar-incs' }, ...POLAR_INCS.map((v) => h('option', { value: String(v).replace('.', ',') })));
    const pm = ed.polarMode | 0;
    const [addOn, addRow] = cb(pm & POLARMODE_BITS.ADDANG, t('Ek açılar'), 'POLARMODE 4');
    const addSel = h('select', { size: '5', class: 'vc-ds-addang' }, ...(ed.polarAdd || []).map((a) => h('option', { value: String(a) }, `${String(a).replace('.', ',')}°`)));
    const addNew = numIn('', t('Ek açı (derece)')); addNew.value = '';
    const addAng = () => {
      let list;
      try { list = parseAddAng([...[...addSel.options].map((o) => +o.value), addNew.value]); } catch { H.toast(t('POLARADDANG: ";" ile ayrılmış en çok 10 açı (derece)'), true); return; }
      addSel.replaceChildren(...list.map((a) => h('option', { value: String(a) }, `${String(a).replace('.', ',')}°`)));
      addNew.value = ''; addOn.checked = true;
    };
    const [, otOrthoRow] = radio('vc-otrack', !(pm & POLARMODE_BITS.OTRACK_POLAR), t('Yalnız dik izleme'), 'POLARMODE 2 = 0');
    const [otPolar, otPolarRow] = radio('vc-otrack', pm & POLARMODE_BITS.OTRACK_POLAR, t('Tüm polar açı ayarlarıyla izle'), 'POLARMODE 2');
    const [, amAbsRow] = radio('vc-polarmeas', !(pm & POLARMODE_BITS.RELATIVE), t('Mutlak'), 'POLARMODE 1 = 0');
    const [amRel, amRelRow] = radio('vc-polarmeas', pm & POLARMODE_BITS.RELATIVE, t('Son parçaya göre'), 'POLARMODE 1');
    const [shAcq, shAcqRow] = cb(pm & POLARMODE_BITS.SHIFT_ACQUIRE, t('İz noktasını Shift ile edin'), 'POLARMODE 8');
    // --- Nesne yakalama
    const [osOn, osRow] = cb(AIDS.osnap.get(H), t('Nesne yakalama açık (F3)'));
    const [otOn, otRow] = cb(AIDS.otrack.get(H), t('Nesne yakalama izleme açık (F11)'));
    const boxes = {};
    const col = (ks) => h('div', { class: 'vc-osn-col' }, ...ks.map((k) => {
      const c = h('input', { type: 'checkbox', checked: !!(st.mask & S.OSMODE_BITS[k]) });
      boxes[k] = c;
      return h('label', { title: S.SNAP_ABBR[k] }, c, glyphCanvas(k), h('span', {}, S.SNAP_NAMES[k]), h('code', {}, S.SNAP_ABBR[k]));
    }));
    const grid = h('div', { class: 'vc-osn-grid' }, ...OSNAP_COLS.map(col));
    const setAll = (fn) => { for (const k of S.SNAP_KINDS) boxes[k].checked = fn(k); };
    // --- Dinamik giriş
    const [dynOn, dynRow] = cb(AIDS.dyn.get(H), t('Dinamik girişi aç (F12)'));
    const dynMore = H.app.dynSettingsPane?.({ h, cb, radio }) || null; // Ü1.5: src/ext/dyninput.js
    // --- AutoSnap (AutoCAD: Seçenekler › Çizim)
    const bits = ed.autosnapBits ?? 39;
    const [mk, mkRow] = cb(bits & 1, t('İşaret'), 'AUTOSNAP 1');
    const [mg, mgRow] = cb(bits & 4, t('Mıknatıs'), 'AUTOSNAP 4');
    const [tp, tpRow] = cb(bits & 2, t('AutoSnap ipucunu göster'), 'AUTOSNAP 2');
    const [ab, abRow] = cb(ed.apbox, t('AutoSnap açıklık kutusunu göster'), 'APBOX');
    const color = h('input', { type: 'color', value: st.mcolor });
    const msOut = h('output', {}, String(st.msize)), apOut = h('output', {}, String(ed.aperture ?? 10));
    const ms = h('input', { type: 'range', min: '1', max: '20', step: '1', value: String(st.msize), oninput: () => { msOut.value = ms.value; } });
    const ap = h('input', { type: 'range', min: '1', max: '50', step: '1', value: String(ed.aperture ?? 10), oninput: () => { apOut.value = ap.value; } });
    const panes = {
      snap: h('div', {}, h('div', { class: 'vc-osn-two' }, snapRow, gridRow),
        h('div', { class: 'vc-osn-two' },
          h('fieldset', {}, h('legend', {}, t('Yakalama aralığı')),
            h('label', { class: 'vc-osn-row' }, t('X aralığı'), snapX), h('label', { class: 'vc-osn-row' }, t('Y aralığı'), snapY)),
          h('fieldset', {}, h('legend', {}, t('Izgara aralığı')),
            h('label', { class: 'vc-osn-row' }, t('X aralığı'), gridX), h('label', { class: 'vc-osn-row' }, t('Y aralığı'), gridY))),
        h('fieldset', {}, h('legend', {}, t('Yakalama türü')), stGridRow, stPolarRow,
          h('label', { class: 'vc-osn-row' }, t('Polar uzaklık (POLARDIST; 0: X aralığı)'), pdist)),
        h('p', { class: 'muted' }, t('F7 yalnız ızgarayı gösterir; imleci ızgaraya ya da polar adımlarına F9 yakalaması kenetler. Izgara aralığı 0 ise yakalama aralığı kullanılır.'))),
      polar: h('div', {}, polarRow, incList,
        h('label', { class: 'vc-osn-row' }, t('Artım açısı (POLARANG)'), incSel),
        h('div', { class: 'vc-osn-row' }, addRow, addSel,
          h('div', {}, addNew,
            h('button', { class: 'btn', type: 'button', onclick: addAng }, t('Yeni')),
            h('button', { class: 'btn', type: 'button', onclick: () => { addSel.selectedOptions[0]?.remove(); } }, t('Sil')))),
        h('div', { class: 'vc-osn-two' },
          h('fieldset', {}, h('legend', {}, t('Nesne yakalama izleme ayarları')), otOrthoRow, otPolarRow, shAcqRow),
          h('fieldset', {}, h('legend', {}, t('Polar açı ölçümü')), amAbsRow, amRelRow)),
        h('p', { class: 'muted' }, t('Kutupsal izleme açılınca dik mod (F8) kapanır; Shift basılıyken dik mod geçici olarak tersine döner. Ek açılar artım katı değildir, yalnız kendileri izlenir (en çok {n}).', { n: MAX_ADDANG }))),
      osnap: h('div', {}, h('div', { class: 'vc-osn-two' }, osRow, otRow), grid,
        h('div', { class: 'actions vc-osn-sel' },
          h('button', { class: 'btn', type: 'button', onclick: () => setAll(() => true) }, t('Tümünü seç')),
          h('button', { class: 'btn', type: 'button', onclick: () => setAll(() => false) }, t('Tümünü temizle')),
          h('button', { class: 'btn', type: 'button', onclick: () => setAll((k) => !!(S.DEFAULT_OSMODE & S.OSMODE_BITS[k])) }, t('Varsayılan'))),
        h('p', { class: 'muted' }, t('Tek seferlik: nokta istenirken END, MID, CEN, GCEN, INT, PER, TAN, NEA, APP, EXT, PAR, TT, M2P, FROM, .X/.Y/.XY yazın ya da Shift+sağ tık menüsünü kullanın. Birden çok aday varsa Tab ile aralarında dolaşın. Uzantı ve paralel için uç noktada / çizgi üzerinde kısa süre bekleyin.'))),
      dyn: h('div', {}, dynRow, ...(dynMore?.els || [])),
      autosnap: h('div', {}, mkRow, mgRow, tpRow, abRow,
        h('label', { class: 'vc-osn-row' }, t('İşaret rengi'), color),
        h('label', { class: 'vc-osn-row' }, t('AutoSnap işaret boyutu'), ms, msOut),
        h('label', { class: 'vc-osn-row' }, t('Açıklık boyutu (APERTURE, piksel)'), ap, apOut)),
    };
    let active = cur;
    const tabBtns = DS_TABS.map(([k, label]) => h('button', { type: 'button', role: 'tab', class: 'vc-ds-tab', 'data-tab': k, onclick: () => show(k) }, label));
    const show = (k) => {
      active = k;
      for (const b of tabBtns) { const on = b.dataset.tab === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); }
      for (const [pk, el] of Object.entries(panes)) el.classList.toggle('hidden', pk !== k);
    };
    const ok = () => {
      let m = 0;
      for (const k of S.SNAP_KINDS) if (boxes[k].checked) m |= S.OSMODE_BITS[k];
      ed.osmode = m;
      // Ü1.8: değerler sistem değişkenleriyle doğrulanır (geçersiz değerde pencere açık kalır)
      const ctx = { editor: ed, app: H.app, doc: ed.doc };
      const sv = (n, v) => SYSVARS.set(n, v, { ctx, source: 'dsettings' });
      let dynRes = null; // Ü1.5: iki DYN girişi de kapalıysa DYN kapanır
      try {
        sv('POLARANG', incSel.value);
        sv('POLARADDANG', formatAddAng([...addSel.options].map((o) => +o.value)));
        sv('POLARMODE', (amRel.checked ? POLARMODE_BITS.RELATIVE : 0) | (otPolar.checked ? POLARMODE_BITS.OTRACK_POLAR : 0) | (addOn.checked ? POLARMODE_BITS.ADDANG : 0) | (shAcq.checked ? POLARMODE_BITS.SHIFT_ACQUIRE : 0));
        sv('SNAPUNIT', `${snapX.value.replace(',', '.')},${snapY.value.replace(',', '.')}`);
        sv('GRIDUNIT', `${gridX.value.replace(',', '.')},${gridY.value.replace(',', '.')}`);
        sv('POLARDIST', pdist.value);
        sv('SNAPTYPE', stPolar.checked ? 1 : 0);
        dynRes = dynMore?.apply(sv) || null;
      } catch (err) { H.toast(err.message, true); return; }
      setAid(H, 'osnap', osOn.checked); setAid(H, 'otrack', otOn.checked); setAid(H, 'grid', gridOn.checked); setAid(H, 'dyn', dynOn.checked && dynRes?.dyn !== false);
      setAid(H, 'snap', snapOn.checked);
      setAid(H, 'polar', polarOn.checked);
      ed.autosnapBits = (mk.checked ? 1 : 0) | (tp.checked ? 2 : 0) | (mg.checked ? 4 : 0) | ((ed.autosnapBits ?? 39) & 32);
      ed.apbox = ab.checked;
      ed.aperture = clampInt(ap.value, 1, 50, 10);
      st.msize = clampInt(ms.value, 1, 20, 5);
      if (/^#[0-9a-f]{6}$/i.test(color.value)) st.mcolor = color.value;
      st.tab = active;
      savePrefs(ed);
      H.app.onDraftingChange?.();
      ed.r.requestOverlay?.();
      resolve(m); close();
      H.toast(t('Nesne yakalama {v} — OSMODE {m}', { v: ed.osnap ? t('açık') : t('kapalı'), m }));
    };
    f.append(
      h('h2', {}, t('Çizim ayarları (DSETTINGS)')),
      h('div', { class: 'vc-ds-tabs', role: 'tablist' }, ...tabBtns),
      ...Object.values(panes),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { st.tab = active; savePrefs(ed); resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: ok }, t('Tamam'))),
    );
    show(cur);
  });
}

/** -OSNAP: komut satırından tür listesi (END,MID,PER / NONE) */
async function osnapCmd(ed) {
  const H = getHost();
  let s;
  try { s = await ed.ask('string', t('-OSNAP — Yakalama türleri (ör. END,MID,INT,PER) veya NONE <{v}>', { v: [...S.maskKinds(st.mask)].map((k) => S.SNAP_ABBR[k]).join(',') || 'NONE' })); } catch { return; }
  if (s == null || !String(s).trim()) return;
  const m = S.parseModeList(s);
  if (m == null) { ed.app.message(t('Tanınmayan yakalama türü: {s}', { s }), true); return; }
  if (m === 0) { setOsnapOn(H, false); ed.app.message(t('Nesne yakalama kapatıldı')); return; }
  ed.osmode = m;
  setOsnapOn(H, true);
  ed.app.message(t('Sürekli yakalama: {v} (OSMODE {m})', { v: [...S.maskKinds(m)].map((k) => S.SNAP_ABBR[k]).join(', '), m }));
}

// ---------------- Tutamaç mod döngüsü ----------------
const GRIP_ASK = { stretch: t('Esnetme noktası'), move: t('Taşıma noktası'), rotate: t('Dönme açısı (derece yazın veya nokta seçin)'), scale: t('Ölçek çarpanı (yazın veya nokta seçin)'), mirror: t('Ayna ekseninin ikinci noktası') };
const GRIP_LABEL = { stretch: t('esnet'), move: t('taşı'), rotate: t('döndür'), scale: t('ölçekle'), mirror: t('aynala') };

function startGripMode(H, g) {
  const ed = H.editor, doc = ed.doc;
  if (ed.tool || !ed.sel.has(g.id) || !doc.items.has(g.id)) return;
  const ids = [...ed.sel].filter((id) => { const it = doc.items.get(id); return it && !doc.isLocked(it); });
  if (!ids.length) return;
  const gs = { mode: 'stretch', base: [g.x, g.y], copy: false, copies: 0, pickBase: false };
  const moveSkip = new Set(ids);
  const target = (p) => [g.x + p[0] - gs.base[0], g.y + p[1] - gs.base[1]];
  const stretched = (p) => {
    const it = doc.items.get(g.id);
    if (!it) return null;
    const e = structuredClone(it.e), q = target(p);
    if (g.k === 'move') { transformEntity(e, [1, 0, 0, 1, q[0] - g.x, q[1] - g.y]); return e; }
    return stretchGripEntity(e, g.k, q) ? e : null;
  };
  const upd = () => ed.setPrompt(t('** {v}{v2} ** {v3} [Baz nokta (B) / Kopya (C) / Çıkış (X)] — Boşluk/Enter: sonraki mod', { v: GRIP_MODE_NAMES[gs.mode], v2: gs.copy ? t(' (çoklu kopya)') : '', v3: gs.pickBase ? t('Baz noktası') : GRIP_ASK[gs.mode] }));
  const exit = (msg) => { ed.finishTool(msg); ed.selectionChanged(); };
  const apply = (p, opts) => {
    if (gs.mode === 'stretch') {
      if (!p) return;
      if (gs.copy) {
        const e = stretched(p);
        if (!e) { ed.app.message(t('Bu noktayla esnetilemez'), true); return; }
        delete e.handle;
        doc.addEntities(t('Tutamaç: esnet (kopya)'), [e]); gs.copies++;
        ed.app.message(t('{copies}. kopya oluşturuldu — Enter: bitir', { copies: gs.copies })); ed.r.request();
        return;
      }
      ed.applyGrip(g, target(p));
      exit(t('Tutamaç: esnetildi — geri almak için Ctrl+Z'));
      return;
    }
    const M = gripModeMatrix(gs.mode, gs.base, p || gs.base, opts || {});
    if (!M) { ed.app.message(t('Geçersiz nokta/değer (sıfır çarpan veya çakışık ayna ekseni)'), true); return; }
    const label = t('Tutamaç: {v}', { v: GRIP_LABEL[gs.mode] });
    if (gs.copy) {
      doc.transformIds(`${label} (kopya)`, ids, M, true); gs.copies++;
      ed.app.message(t('{copies}. kopya oluşturuldu — Enter: bitir', { copies: gs.copies })); ed.r.request();
      return;
    }
    doc.transformIds(label, ids, M, false);
    exit(tn('{n} nesne: {v} — geri almak için Ctrl+Z', ids.length, { v: GRIP_LABEL[gs.mode] }));
  };
  const tt = {
    name: 'gripmode', prompt: '', pts: [],
    base: () => (gs.pickBase ? null : gs.base),
    get skipSnapIds() { return gs.mode === 'move' && !gs.copy ? moveSkip : null; },
    onPoint(p) {
      if (gs.pickBase) { gs.base = [p[0], p[1]]; gs.pickBase = false; upd(); return; }
      apply(p, null);
    },
    onValue(s) {
      const v = String(s).trim().toLocaleUpperCase('tr-TR');
      if (v === 'B' || v === 'BAZ' || v === 'BASE') { gs.pickBase = true; upd(); return true; }
      if (v === 'C' || v === 'K' || v === 'COPY' || v === 'KOPYA') { gs.copy = !gs.copy; upd(); return true; }
      if (v === 'X' || v === 'EXIT' || v === 'ÇIKIŞ' || v === 'CIKIS') { exit(gs.copies ? t('{copies} kopya oluşturuldu', { copies: gs.copies }) : ''); return true; }
      const m = gripModeOf(v);
      if (m) { gs.mode = m; upd(); return true; }
      if (!gs.pickBase && (gs.mode === 'rotate' || gs.mode === 'scale') && /^-?(\d+([.,]\d*)?|[.,]\d+)$/.test(v)) {
        const n = +v.replace(',', '.');
        if (!Number.isFinite(n)) return false;
        apply(null, gs.mode === 'rotate' ? { angle: (n * Math.PI) / 180 } : { factor: n });
        return true;
      }
      return false;
    },
    finish() { // Boşluk / Enter / sağ tık
      if (gs.copy && gs.copies) { exit(t('{copies} kopya oluşturuldu', { copies: gs.copies })); return; }
      gs.mode = nextGripMode(gs.mode); upd();
    },
    preview(ctx, r, c) {
      ctx.save();
      ctx.fillStyle = '#2f7cf6'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1;
      for (const q of ed.allGrips()) { const [x, y] = r.toScreen(q.x, q.y); ctx.fillRect(x - 4, y - 4, 8, 8); ctx.strokeRect(x - 4.5, y - 4.5, 9, 9); }
      const [hx, hy] = r.toScreen(g.x, g.y);
      ctx.fillStyle = '#e5484d'; ctx.fillRect(hx - 5, hy - 5, 10, 10); ctx.strokeRect(hx - 5.5, hy - 5.5, 11, 11); // sıcak tutamaç
      ctx.restore();
      if (gs.pickBase) return;
      ctx.save(); ctx.setLineDash([4, 3]); linePath(ctx, r, [gs.base, c]); ctx.restore();
      if (gs.mode === 'stretch') { const e = stretched(c); if (e) previewEntity(ctx, r, ed, e); return; }
      const M = gripModeMatrix(gs.mode, gs.base, c);
      if (!M) return;
      previewPrims(ctx, r, ed, ids, M);
      const dx = c[0] - gs.base[0], dy = c[1] - gs.base[1];
      if (gs.mode === 'rotate') drawLabel(ctx, r, c, `${H.fmt(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360, 2)}°`);
      else if (gs.mode === 'scale') drawLabel(ctx, r, c, `×${H.fmt(Math.hypot(dx, dy), 4)}`);
      else if (gs.mode === 'move') drawLabel(ctx, r, c, `${H.fmt(Math.hypot(dx, dy))} ${ed.unitName()}`);
    },
  };
  ed.cancel(true);
  ed.tool = tt;
  upd();
  ed.app.onTool?.('gripmode');
  ed.r.request();
}

/** Sınama erişimi (DOM'suz akışlar: geçersiz kılma, TT, nokta süzgeçleri, FROM/M2P) — uygulama kullanmaz */
export const __osnap = { st, inputHook, startOverride, reset, snapExtra };
