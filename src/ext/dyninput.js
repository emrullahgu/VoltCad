// Ü1.5 — Dinamik giriş (DYN, F12) arayüzü: imleç yanında istem ve seçenekler (DYNPROMPT), işaretçi girişi X/Y
// alanları, boyut girişi uzunluk/açı alanları (Tab ile geçiş, kilitli alanda kilit simgesi), ↓ ile seçenek listesi,
// ikinci noktada göreli koordinat (# mutlak, @ göreli), Esc temiz durum.
// Saf mantık: src/cmdline/dyn.js. Belge: docs/features/dynamic-input.md.
// Komut satırı tek metin kaynağıdır: yazılan her şey #cmdInput'a gider (main.js); bu modül Tab/virgül/↓/Enter'ı
// main.js'ten önce (yakalama aşaması) işler ve Enter'da alanlardan editörün okuyacağı girdiyi kurar.
// Çekirdek kancaları (editor.js): dynUi (eski tuval ipucunu kapatır), inputLock (imleç kilidi), pointSeq (nokta kabulü).
import { getHost } from '../ext-api.js';
import { t } from '../i18n.js';
import { SYSVARS } from '../sysvars.js';
import { activeSpec, fmtNum } from '../prompt.js';
import { unitsOf } from '../units.js';
import { spaceSubmits } from '../cmdkeys.js';
import { uiHasKeys } from '../ui/focus.js';
import { DynFields, dynFlags, fieldKind, isPolarKind } from '../cmdline/dyn.js';

const PREF_KEY = 'voltcad.dyn';
const st = {
  tool: null, key: '', fields: null, kind: null, // alanların ait olduğu araç/taban/nokta sırası
  menu: null, menuSel: 0,                          // ↓ seçenek listesi
  els: null,
};

const sv = (n) => SYSVARS.get(n);
const flagsOf = (ed) => dynFlags(ed, sv);
const typingEl = (a) => a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable);

/** Eski (spec'siz) araçta nokta istemi sayılan metin: nokta/köşe/merkez (TR) ya da point/corner/center (EN) */
const POINT_WORDS = /nokta|köşe|merkez|\bpoints?\b|\bcorner|\bcent(?:er|re)\b/i;
/**
 * Etkin istem nokta istiyor mu? Yapılandırılmış istemde inputKind. Eski araçta onPoint tek başına yetmez (sayı ve
 * nesne seçme istemleri de onPoint taşır: ÇOKGEN kenar sayısı, BÖL parça sayısı): taban noktası varsa ya da istem
 * metni bir nokta istiyorsa. Öteki eski istemler tek alanlıdır (yazılan metin olduğu gibi gider).
 */
function pointPrompt(ed) {
  const tool = ed.tool;
  const spec = activeSpec(tool);
  if (spec) return spec.inputKind === 'point';
  if (!tool?.onPoint) return false;
  return !!baseOf(ed) || POINT_WORDS.test(String(tool.prompt || ''));
}
function baseOf(ed) { try { return ed.tool?.base?.() || null; } catch { return null; } }
function ctxOf(ed, f = flagsOf(ed)) {
  const base = baseOf(ed);
  return { base, cursor: ed.cursor, toU: (v) => ed.toU(v), hasBase: !!base, relative: f.pointer && !f.picoords, units: unitsOf(ed.doc) };
}

/** Alanları araç, taban ve nokta sırasına göre kurar (nokta kabul edilince ya da araç değişince sıfırlanır) */
function sync(ed) {
  if (ed.dyn && !ed.dynBits && ed.dynBits !== undefined) ed.dynBits = 3; // DYNMODE 0 sonrası F12: AutoCAD 3 ile açar
  const f = flagsOf(ed);
  const base = ed.tool ? baseOf(ed) : null;
  const kind = ed.tool && ed.tool.name !== 'pan' ? fieldKind(f, { pointPrompt: pointPrompt(ed), hasBase: !!base }) : null;
  const key = `${kind}|${base ? `${base[0]},${base[1]}` : ''}|${ed.pointSeq || 0}|${ed.tool?.prompt || ''}|${ed.tool ? Object.values(unitsOf(ed.doc)) : ''}`; // komut sürerken LUNITS… değişirse alanlar yeni birimle kurulur
  if (ed.tool !== st.tool || key !== st.key) {
    st.tool = ed.tool; st.key = key; st.kind = kind;
    st.fields = kind ? new DynFields(kind, unitsOf(ed.doc)) : null;
    if (ed.inputLock?.src === 'dyn') ed.inputLock = null;
  }
  return f;
}
function reset(ed) {
  st.tool = null; st.key = ''; st.fields = null; st.kind = null;
  if (ed?.inputLock?.src === 'dyn') ed.inputLock = null;
  hideMenu();
  if (!ed?.tool) hideAll(); // Esc / komut bitti: ipucu bir sonraki çizimi beklemeden kalkar
}

/** Kilitli alanları editöre bildirir (imleç kilide uyar) */
function applyLock(ed) {
  const lk = st.fields?.lock(ed.ucs?.a || 0);
  const base = baseOf(ed);
  if (lk) ed.inputLock = { ...lk, src: 'dyn', tool: ed.tool, base: base ? [base[0], base[1]] : null };
  else if (ed.inputLock?.src === 'dyn') ed.inputLock = null;
  ed.refreshCursor?.();
  ed.r?.requestOverlay?.();
}

// ---------------------------------------------------------------- tuşlar
function onCmdKey(e, ed, input) {
  if (st.menu && menuKey(e, ed)) return;
  if (!ed.dyn || !ed.tool || e.ctrlKey || e.altKey || e.metaKey) return;
  sync(ed);
  const F = st.fields;
  if (e.key === 'Tab') {
    if (!F || F.n < 2) return;
    if (!input.value && (ed.snapCands?.length || 0) >= 2) return; // Ü1.7: Tab yakalama adayları arasında dolaşır
    const nb = F.tab(input.value, ctxOf(ed), e.shiftKey);
    if (nb == null) return;
    e.preventDefault(); e.stopPropagation();
    input.value = nb; input.select?.();
    applyLock(ed);
    return;
  }
  if (e.key === ',' && F) {
    const nb = F.comma(input.value, ctxOf(ed));
    if (nb == null) return;
    e.preventDefault(); e.stopPropagation();
    input.value = nb;
    applyLock(ed);
    return;
  }
  if (e.key === 'ArrowDown' && !input.value && options(ed).length) {
    e.preventDefault(); e.stopPropagation();
    showMenu(ed);
    return;
  }
  if (e.key === 'Escape') { reset(ed); return; } // main.js escapeAll komutu iptal eder
  const submit = e.key === 'Enter' || (e.key === ' ' && spaceSubmits(input.value, ed.tool));
  if (submit && F) {
    const r = F.compose(input.value, ctxOf(ed));
    if (r.text != null) input.value = r.text;
  }
}

/** Tuvale odaklıyken: Tab alan değiştirir, ↓ seçenek listesini açar, Esc alanları sıfırlar */
function onWinKey(e, ed) {
  if (document.getElementById('dlg')?.open || typingEl(document.activeElement)) return; // komut satırı: onCmdKey
  if (st.menu && menuKey(e, ed)) return;
  if (e.key === 'Escape') { reset(ed); return; }
  if (!ed.dyn || !ed.tool || e.ctrlKey || e.altKey || e.metaKey || uiHasKeys()) return;
  sync(ed);
  if (e.key === 'Tab' && st.fields?.n > 1 && (ed.snapCands?.length || 0) < 2) {
    e.preventDefault(); e.stopPropagation();
    st.fields.tab('', ctxOf(ed), e.shiftKey);
    applyLock(ed);
  } else if (e.key === 'ArrowDown' && options(ed).length) {
    e.preventDefault(); e.stopPropagation();
    showMenu(ed);
  }
}

// ---------------------------------------------------------------- ↓ seçenek listesi
function options(ed) { try { return ed.promptOptions?.() || []; } catch { return []; } }
function showMenu(ed) {
  const opts = options(ed);
  if (!opts.length || !st.els) return;
  st.menu = opts;
  st.menuSel = Math.max(0, opts.findIndex((o) => o.isDefault));
  renderMenu(ed);
}
function hideMenu() {
  st.menu = null;
  st.els?.menu.classList.add('hidden');
}
function pick(ed, i) {
  const o = st.menu?.[i];
  hideMenu();
  if (o) ed.chooseKeyword(o.submit);
}
/** Liste açıkken tuşlar: ↑/↓ gezinme, Enter/Boşluk seçme, Esc kapatma (komut sürer). true: işlendi */
function menuKey(e, ed) {
  const n = st.menu.length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') st.menuSel = (st.menuSel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
  else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); pick(ed, st.menuSel); return true; }
  else if (e.key === 'Escape') hideMenu();
  else return false;
  e.preventDefault(); e.stopPropagation();
  if (st.menu) renderMenu(ed);
  return true;
}
function renderMenu(ed) {
  const H = getHost(), { h } = H, m = st.els.menu;
  m.replaceChildren(...st.menu.map((o, i) => h('div', {
    class: 'vc-dyn-mi' + (i === st.menuSel ? ' sel' : '') + (o.isDefault ? ' def' : ''), role: 'option',
    onmousedown: (e) => { e.preventDefault(); e.stopPropagation(); },
    onclick: (e) => { e.preventDefault(); e.stopPropagation(); pick(ed, i); },
  }, (o.isDefault ? '• ' : '') + o.label)));
  m.classList.remove('hidden');
  const box = st.els.box;
  m.style.left = box.style.left;
  m.style.top = (parseFloat(box.style.top) || 0) + box.offsetHeight + 2 + 'px';
}

// ---------------------------------------------------------------- görünüm
const LOCK_SVG = '<svg viewBox="0 0 10 12" width="9" height="11" aria-hidden="true"><rect x="1" y="5" width="8" height="6.5" rx="1" fill="currentColor"/><path d="M3 5V3.5a2 2 0 0 1 4 0V5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';

/** İmleç yanındaki istem metni: komut adı ve [seçenekler] atılır (seçenekler ↓ ile), varsayılan kalır */
function promptText(ed) {
  const p = String(ed.tool?.prompt || '');
  return p.replace(/^[^—]*—\s*/, '').replace(/\s*\[[^\]]*\]/, '').replace(/\s*:\s*$/, '');
}

function fieldEl(F, i, buffer, live, c) {
  const f = F.f[i], act = i === F.active;
  const ut = live[i] != null ? F.liveText(i, live[i], c) : null, lt = live[i] != null ? ut ?? fmtNum(live[i]) : '';
  let text, cls = 'vc-dyn-f';
  if (act) { text = buffer; cls += ' act'; if (!buffer) { text = lt; cls += ' sel'; } } else if (f.locked) { text = f.text; cls += ' lock'; } else { text = lt; cls += ' live'; }
  if (isPolarKind(F.kind) && i === 1 && text !== '' && F.liveText(1, 0, c) == null) text += '°';
  return { text, cls, locked: f.locked && !act };
}
function paintField(el, d, floating = false) {
  el.className = (floating ? 'vc-dyn ' : '') + d.cls; // floating: tuval üzerinde mutlak konumlu (uzunluk/açı)
  el.innerHTML = '';
  el.append(document.createTextNode(d.text || '\u00a0'));
  if (d.locked) el.insertAdjacentHTML('beforeend', LOCK_SVG);
}

function hideAll() {
  const E = st.els; if (!E) return;
  E.box.classList.add('hidden'); E.len.classList.add('hidden'); E.ang.classList.add('hidden');
  if (st.menu) hideMenu();
}

function render(ctx, r, ed, input) {
  const E = st.els;
  if (!E) return;
  if (!ed.dyn || !ed.tool || !ed.cursorScreen || ed.tool.name === 'pan') { hideAll(); return; }
  const f = sync(ed);
  const F = st.fields;
  const wrap = E.box.parentElement, W = wrap?.clientWidth || 800, Hh = wrap?.clientHeight || 600;
  const buffer = input?.value || '';
  const c = ctxOf(ed, f);
  const live = F ? F.live(c) : [];
  // istem satırı + satır içi alanlar
  const msg = f.prompt ? promptText(ed) : '';
  const opts = f.prompt ? options(ed) : [];
  E.msg.textContent = msg;
  E.msg.classList.toggle('hidden', !msg);
  E.arrow.classList.toggle('hidden', !opts.length);
  E.arrow.title = opts.map((o) => o.label).join(' / ');
  const inline = F && F.kind !== 'polar'; // ppolar (yalnız işaretçi girişi): uzunluk < açı imleç kutusunda
  E.inl.replaceChildren();
  if (inline) {
    for (let i = 0; i < F.n; i++) {
      if (i && F.kind === 'ppolar') { const sep = document.createElement('span'); sep.textContent = '<'; E.inl.append(sep); }
      const s = document.createElement('span'); paintField(s, fieldEl(F, i, buffer, live, c)); E.inl.append(s);
    }
  }
  E.inl.classList.toggle('hidden', !inline);
  const showBox = !!msg || inline || opts.length;
  E.box.classList.toggle('hidden', !showBox);
  const [cx, cy] = ed.cursorScreen;
  if (showBox) {
    const bw = E.box.offsetWidth || 160, bh = E.box.offsetHeight || 22;
    E.box.style.left = Math.max(2, Math.min(W - bw - 2, cx + 22)) + 'px';
    E.box.style.top = Math.max(2, Math.min(Hh - bh - 2, cy + 22)) + 'px';
  }
  // boyut girişi: uzunluk ve açı alanları, ölçü çizgisi ve açı yayı (tuvalde)
  const polar = F?.kind === 'polar' && c.base;
  E.len.classList.toggle('hidden', !polar);
  E.ang.classList.toggle('hidden', !polar);
  if (!polar) return;
  const B = r.toScreen(c.base[0], c.base[1]), C = r.toScreen(ed.cursor[0], ed.cursor[1]);
  const dx = C[0] - B[0], dy = C[1] - B[1], L = Math.hypot(dx, dy);
  paintField(E.len, fieldEl(F, 0, buffer, live, c), true);
  paintField(E.ang, fieldEl(F, 1, buffer, live, c), true);
  if (L < 2) { E.len.classList.add('hidden'); E.ang.classList.add('hidden'); return; }
  const nx = dy / L, ny = -dx / L, off = 26; // ölçü çizgisi lastik çizginin solunda (ekran)
  const P0 = [B[0] + nx * off, B[1] + ny * off], P1 = [C[0] + nx * off, C[1] + ny * off];
  ctx.save();
  ctx.strokeStyle = 'rgba(138,180,248,.85)'; ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(B[0] + nx * 4, B[1] + ny * 4); ctx.lineTo(B[0] + nx * (off + 4), B[1] + ny * (off + 4));
  ctx.moveTo(C[0] + nx * 4, C[1] + ny * 4); ctx.lineTo(C[0] + nx * (off + 4), C[1] + ny * (off + 4));
  ctx.moveTo(P0[0], P0[1]); ctx.lineTo(P1[0], P1[1]);
  ctx.stroke();
  // açı yayı: UCS X ekseninden lastik çizgiye, imlecin bulunduğu yarıda
  const ua = ed.ucs?.a || 0;
  const du = F.delta(c) || [1, 0];
  const a = Math.atan2(du[1], du[0]);
  const R = Math.min(L, 70) / Math.max(1e-12, r.view?.s || 1);
  const at = (th) => r.toScreen(c.base[0] + R * Math.cos(ua + th), c.base[1] + R * Math.sin(ua + th));
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  const X0 = r.toScreen(c.base[0], c.base[1]), X1 = at(0);
  ctx.moveTo(X0[0], X0[1]); ctx.lineTo(X1[0] + (X1[0] - X0[0]) * 0.3, X1[1] + (X1[1] - X0[1]) * 0.3);
  ctx.stroke(); ctx.setLineDash([]);
  ctx.beginPath();
  const N = 24;
  for (let k = 0; k <= N; k++) { const q = at((a * k) / N); k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }
  ctx.stroke();
  ctx.restore();
  const place = (el, x, y) => {
    const w = el.offsetWidth || 50, hgt = el.offsetHeight || 18;
    el.style.left = Math.max(2, Math.min(W - w - 2, x - w / 2)) + 'px';
    el.style.top = Math.max(2, Math.min(Hh - hgt - 2, y - hgt / 2)) + 'px';
  };
  place(E.len, (P0[0] + P1[0]) / 2, (P0[1] + P1[1]) / 2);
  const M = at(a / 2), mx = M[0] - B[0], my = M[1] - B[1], ml = Math.hypot(mx, my) || 1;
  place(E.ang, M[0] + (mx / ml) * 26, M[1] + (my / ml) * 16);
}

function injectStyle() {
  if (document.getElementById('vc-dyn-style')) return;
  const s = document.createElement('style');
  s.id = 'vc-dyn-style';
  s.textContent = `
.vc-dyn{position:absolute;z-index:30;pointer-events:none;font:12px system-ui,sans-serif;white-space:nowrap}
.vc-dyn-box{display:flex;align-items:center;gap:6px;padding:3px 6px;background:rgba(28,32,40,.92);color:#e6e9ef;border:1px solid #2c5596;border-radius:3px}
.vc-dyn-inl{display:flex;gap:4px}
.vc-dyn-f{display:inline-flex;align-items:center;gap:3px;min-width:52px;padding:1px 5px;background:#f4f6fa;color:#1b1f24;border:1px solid #8aa4cc;border-radius:2px}
.vc-dyn-f.act{outline:2px solid #3c78ff;outline-offset:-1px}
.vc-dyn-f.sel{background:#3c78ff;color:#fff}
.vc-dyn-f.live{color:#5a6270}
.vc-dyn-f.lock{background:#e5ecf7}
.vc-dyn-f svg{flex:none;opacity:.8}
.vc-dyn-arrow{pointer-events:auto;cursor:pointer;padding:0 3px;border:1px solid #5b7bb0;border-radius:2px;line-height:14px}
.vc-dyn-menu{position:absolute;z-index:31;min-width:120px;padding:2px 0;background:#1f242c;color:#e6e9ef;border:1px solid #2c5596;border-radius:3px;font:12px system-ui,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.4)}
.vc-dyn-mi{padding:3px 10px;cursor:pointer}
.vc-dyn-mi.sel,.vc-dyn-mi:hover{background:#2c5596}
body.light .vc-dyn-box{background:rgba(255,255,255,.95);color:#1b1f24}
body.light .vc-dyn-menu{background:#fff;color:#1b1f24}
body.light .vc-dyn-mi.sel,body.light .vc-dyn-mi:hover{background:#cfe0ff}
`;
  document.head.append(s);
}

function loadPrefs(ed) {
  try { const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); if (Number.isInteger(p.bits) && p.bits >= 0 && p.bits <= 3) ed.dynBits = p.bits; } catch { /* yok say */ }
}
function savePrefs(ed) {
  try { localStorage.setItem(PREF_KEY, JSON.stringify({ bits: ed.dynBits ?? 3 })); } catch { /* yok say */ }
}

/** DSETTINGS › Dinamik Giriş sekmesi ek denetimleri (src/ext/osnap.js çağırır) */
function settingsPane(ed, { h, cb, radio }) {
  // DYN açıkken 0 bit 3 sayılır (dynFlags); kapalıyken DYNMODE 0 → iki kutu da boş
  const bits = ed.dyn ? (ed.dynBits || 3) : (ed.dynBits ?? 3);
  const [pi, piRow] = cb(bits & 1, t('İşaretçi girişini aç'), 'DYNMODE 1');
  const [di, diRow] = cb(bits & 2, t('Mümkünse boyut girişini aç'), 'DYNMODE 2');
  const [pr, prRow] = cb((sv('DYNPROMPT') ?? 1) !== 0, t('Komut istemlerini ve seçenekleri imleç yanında göster'), 'DYNPROMPT');
  const [, polRow] = radio('vc-dynfmt', !(sv('DYNPIFORMAT') ?? 0), t('Kutupsal biçim'), 'DYNPIFORMAT 0');
  const [car, carRow] = radio('vc-dynfmt', !!(sv('DYNPIFORMAT') ?? 0), t('Kartezyen biçim'), 'DYNPIFORMAT 1');
  const [rel, relRow] = radio('vc-dyncrd', !(sv('DYNPICOORDS') ?? 0), t('Göreli koordinatlar'), 'DYNPICOORDS 0');
  const [, absRow] = radio('vc-dyncrd', !!(sv('DYNPICOORDS') ?? 0), t('Mutlak koordinatlar'), 'DYNPICOORDS 1');
  const els = [
    h('fieldset', {}, h('legend', {}, t('İşaretçi girişi')), piRow,
      h('div', { class: 'vc-osn-two' },
        h('fieldset', {}, h('legend', {}, t('İkinci nokta biçimi')), polRow, carRow),
        h('fieldset', {}, h('legend', {}, t('İkinci nokta koordinatları')), relRow, absRow))),
    h('fieldset', {}, h('legend', {}, t('Boyut girişi')), diRow),
    h('fieldset', {}, h('legend', {}, t('Dinamik istemler')), prRow),
    h('p', { class: 'muted' }, t('Tab alanlar arasında geçer ve yazılan değeri kilitler. İkinci noktada # mutlak, @ göreli koordinat zorlar. <45 sonraki noktanın açısını kilitler. ↓ seçenek listesini açar.')),
  ];
  return {
    els,
    /** Dönüş {dyn:false}: iki giriş de kapalı → DYN kapandı (DYNMODE 0); çağıran ana DYN kutusuyla yeniden açmasın */
    apply(set) {
      const b = (pi.checked ? 1 : 0) | (di.checked ? 2 : 0);
      if (b) ed.dynBits = b;
      else set('DYNMODE', 0); // AutoCAD: iki kutu boş = DYNMODE 0 (DYN kapalı); F12 yeniden 3 ile açar
      set('DYNPROMPT', pr.checked ? 1 : 0);
      set('DYNPIFORMAT', car.checked ? 1 : 0);
      set('DYNPICOORDS', rel.checked ? 0 : 1);
      savePrefs(ed);
      return b ? null : { dyn: false };
    },
  };
}

// ---------------------------------------------------------------- başlatma
let tries = 0;
function init() {
  const H = getHost();
  if (!H || !H.app || !H.editor || !H.renderer || !document.getElementById('canvasWrap')) { if (++tries < 400) setTimeout(init, 25); return; }
  const ed = H.editor, app = H.app;
  const wrap = document.getElementById('canvasWrap');
  const input = document.getElementById('cmdInput'), form = document.getElementById('cmdForm');
  loadPrefs(ed);
  injectStyle();
  ed.dynUi = true; // editor.js: eski tuval ipucu kapanır
  const mk = (cls) => { const el = document.createElement('div'); el.className = 'vc-dyn hidden ' + cls; wrap.append(el); return el; };
  const box = mk('vc-dyn-box');
  const msg = document.createElement('span'); msg.className = 'vc-dyn-msg';
  const arrow = document.createElement('span'); arrow.className = 'vc-dyn-arrow hidden'; arrow.textContent = '\u25BE'; arrow.setAttribute('role', 'button'); arrow.setAttribute('aria-label', t('Seçenekler'));
  arrow.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
  arrow.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (st.menu) hideMenu(); else showMenu(ed); });
  const inl = document.createElement('span'); inl.className = 'vc-dyn-inl';
  box.append(msg, arrow, inl);
  const len = mk('vc-dyn-f'), ang = mk('vc-dyn-f');
  const menu = document.createElement('div'); menu.className = 'vc-dyn-menu hidden'; menu.setAttribute('role', 'listbox'); wrap.append(menu);
  st.els = { box, msg, arrow, inl, len, ang, menu };
  const prevOv = H.renderer.overlay;
  H.renderer.overlay = (ctx, r) => { prevOv?.(ctx, r); try { render(ctx, r, ed, input); } catch (err) { console.warn('DYN', err); } };
  form?.addEventListener('keydown', (e) => onCmdKey(e, ed, input), true);
  form?.addEventListener('submit', () => { st.key = ''; if (ed.inputLock?.src === 'dyn') ed.inputLock = null; }, true);
  input?.addEventListener('input', () => ed.r?.requestOverlay?.());
  window.addEventListener('keydown', (e) => onWinKey(e, ed), true);
  document.addEventListener('pointerdown', (e) => { if (st.menu && !menu.contains(e.target) && e.target !== arrow) hideMenu(); }, true);
  const prevTool = app.onTool;
  app.onTool = (...a) => { prevTool?.(...a); reset(ed); };
  const prevDraft = app.onDraftingChange;
  app.onDraftingChange = (...a) => { prevDraft?.(...a); savePrefs(ed); if (!ed.dyn) reset(ed); };
  app.dynSettingsPane = (o) => settingsPane(ed, o);
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') setTimeout(init, 0);

export const __dyninput = { st, sync, reset, applyLock, onCmdKey, promptText, settingsPane };
