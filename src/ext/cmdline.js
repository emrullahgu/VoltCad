// Komut satırı: otomatik tamamlama, AutoCorrect, Yukarı/Aşağı geçmişi, F2 geçmiş penceresi, komut günlüğü (Ü1.4).
// Saf mantık: src/cmdline/autocomplete.js · ana süreç günlük dosyası: electron/ipc/cmdlog.cjs · ayrıntı:
// docs/features/komutsatiri-tamamlama.md · testler: tests/u1-tamamla.test.js
//
// main.js'e bağlantı: app.cmdline = { keydown(e) → true: tuş işlendi, accept() → false: gönderme (öneri kendisi çalıştı),
// hide() }. Komut satırı geçmişi ve önerileri yalnız bu dosyadadır.
//
// Komutlar: INPUTSEARCHOPTIONS (ayarlar), TEXTSCR (F2 penceresi), GRAPHSCR (kapat), COPYHIST (geçmişi panoya),
// LOGFILEON / LOGFILEOFF (günlük dosyası). Değişkenler: AUTOCOMPLETEMODE, AUTOCOMPLETEDELAY, CLIPROMPTLINES,
// CMDINPUTHISTORYMAX, LOGFILEMODE, LOGFILEPATH (salt okunur), LOGFILENAME (salt okunur).
// Veri: geçmiş, kullanım sayıları, öğrenilen düzeltmeler ve ayarlar yalnız bu cihazın tarayıcı deposundadır; ağa çıkmaz.
// Günlük dosyası masaüstünde userData/logs/<çizim>.log, web'de tarayıcı deposu (F2 penceresinden .log olarak kaydedilir).
import { registerCommand, registerAction, registerSysvar, getSysvar, registerInit, registerLispInstaller, getHost } from '../ext-api.js';
import { SYSVARS } from '../sysvars.js';
import { resolveCommand, isKnownCommand } from '../editor.js';
import { t } from '../i18n.js';
import { sayi } from '../karar.js';
import { numLang } from '../ui/numinput.js';
import { currentSpec, answersPrompt } from '../selectobj.js'; // Ü3.2
import { foldTr } from '../touch/palette.js';
import { currentEntries } from './touchpalette.js';
import { hintWords, wordHint } from '../cmdline/wordhints.js';
import { shownCommand } from '../cmdnames.js';
import {
  AC, AUTOCOMPLETEMODE_DEFAULT, AUTOCOMPLETEDELAY_DEFAULT, CMDINPUTHISTORYMAX_DEFAULT, CLIPROMPTLINES_DEFAULT, COMMAND_HISTORY_MAX, TIER,
  normalizeSearchOptions, buildIndex, suggest, preferLearned, typedPart, isKnownInput, corrections, parseCorrections, learnCorrection, autoCorrected,
  parseUsage, bumpUsage, parseHistory, pushHistory, historyStep, pushLine, searchLines, promptLine, logHeader, logBaseName,
} from '../cmdline/autocomplete.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';
const K = Object.freeze({
  hist: 'voltcad.history', // eski anahtar korunur (Ü1.4 öncesi geçmiş kaybolmasın)
  input: 'voltcad.history.input', usage: 'voltcad.cmdusage', mem: 'voltcad.autocorrect', opts: 'voltcad.inputsearch', weblog: 'voltcad.cmdlog',
});
const WEBLOG_MAX = 512 * 1024;

function store() { try { return HAS_DOM ? window.localStorage : null; } catch { return null; } }
function load(k) { try { return store()?.getItem(k) ?? null; } catch { return null; } }
function save(k, v) { try { store()?.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); } catch { /* kota / kapalı depo */ } }
const desktop = () => (HAS_DOM && window.desktop && typeof window.desktop.call === 'function' ? window.desktop : null);

const S = {
  opts: normalizeSearchOptions(safeJson(load(K.opts))),
  usage: parseUsage(load(K.usage)),
  mem: parseCorrections(load(K.mem)),
  cmdHist: parseHistory(load(K.hist)),
  inHist: parseHistory(load(K.input), 100),
  histIdx: -1, histDraft: '',
  items: [], sel: 0, navigated: false, shown: false, query: '', delayT: 0,
  index: null, indexAt: 0, indexDoc: null,
  lines: [], curPrompt: '', answered: false, inSubmit: false,
  logBuf: [], logT: 0, logName: '', logDir: '', logOn: false,
  box: null, recent: null, recentT: 0, win: null,
};
function safeJson(s) { try { return s ? JSON.parse(s) : null; } catch { return null; } }

let lispRef = null;
registerLispInstaller((l) => { lispRef = l; S.index = null; });

// ------------------------------------------------------------------ sistem değişkenleri
registerSysvar('AUTOCOMPLETEMODE', { type: 'int', init: AUTOCOMPLETEMODE_DEFAULT, min: 0, max: 63, scope: 'registry',
  desc: t('Otomatik tamamlama: 1 açık, 2 satır içi tamamla, 4 öneri listesi, 8 simgeler, 16 sistem değişkenleri hariç, 32 gecikmeli') });
registerSysvar('AUTOCOMPLETEDELAY', { type: 'real', init: AUTOCOMPLETEDELAY_DEFAULT, min: 0, max: 10, scope: 'registry',
  desc: t('Öneri listesi gecikmesi (sn; AUTOCOMPLETEMODE 32 biti açıkken)') });
registerSysvar('CLIPROMPTLINES', { type: 'int', init: CLIPROMPTLINES_DEFAULT, min: 0, max: 50, scope: 'registry',
  desc: t('Komut satırının üstünde gösterilen son geçmiş satırı sayısı (0 kapalı)'), onChange: () => renderRecent(true) });
registerSysvar('CMDINPUTHISTORYMAX', { type: 'int', init: CMDINPUTHISTORYMAX_DEFAULT, min: 0, max: 100, scope: 'registry',
  desc: t('Komut içinde saklanan önceki girdi sayısı (Yukarı/Aşağı ok)') });
registerSysvar('LOGFILEMODE', { type: 'int', init: 0, values: [0, 1], scope: 'registry',
  desc: t('Komut geçmişi günlük dosyasına yazılsın (1 açık; LOGFILEON / LOGFILEOFF)'), onChange: (v) => (Number(v) === 1 ? startLog() : stopLog()) });
registerSysvar('LOGFILEPATH', { type: 'string', readOnly: true, desc: t('Komut günlüğü klasörü'),
  get: () => (desktop() ? S.logDir : t('(tarayıcı deposu)')) });
registerSysvar('LOGFILENAME', { type: 'string', readOnly: true, desc: t('Geçerli komut günlüğü dosyasının adı'), get: () => S.logName });

// ------------------------------------------------------------------ komutlar
registerCommand(['INPUTSEARCHOPTIONS', 'GIRISARAMASECENEKLERI', 'GİRİŞARAMASEÇENEKLERİ', 'TAMAMLAMAAYAR'], 'inputsearchoptions');
registerCommand(['TEXTSCR', 'KOMUTGECMISI', 'KOMUTGEÇMİŞİ'], 'textscr');
registerCommand(['GRAPHSCR'], 'graphscr');
registerCommand(['COPYHIST', 'GECMISKOPYALA', 'GEÇMİŞKOPYALA'], 'copyhist');
registerCommand(['LOGFILEON', 'GUNLUKAC', 'GÜNLÜKAÇ'], 'logfileon');
registerCommand(['LOGFILEOFF', 'GUNLUKKAPAT', 'GÜNLÜKKAPAT'], 'logfileoff');
registerAction('inputsearchoptions', () => { optionsDialog(); });
registerAction('textscr', () => { openWin(true); });
registerAction('graphscr', () => { openWin(false); });
registerAction('copyhist', () => { copyHistory(); });
registerAction('logfileon', () => { setLogMode(1); });
registerAction('logfileoff', () => { setLogMode(0); });

function setLogMode(v) {
  try { SYSVARS.set('LOGFILEMODE', v, { source: 'command' }); } catch (err) { toast(err.message, true); return; }
  toast(v ? t('Komut günlüğü açık: {file}', { file: logLocation() }) : t('Komut günlüğü kapalı'));
}
function toast(msg, err = false) { getHost()?.toast?.(msg, err); }
/** Komut yok ve seçim penceresi / çit / çokgen istemi de açık değil: yazılan metin komut adıdır (öneri ve AutoCorrect yalnız burada) */
const isIdle = (ed) => !ed || !(ed.tool || ed.pendingCommand || ed.lispSelect || currentSpec(ed));
const acMode = () => Number(getSysvar('AUTOCOMPLETEMODE', AUTOCOMPLETEMODE_DEFAULT)) | 0;

// ------------------------------------------------------------------ öneri dizini

/** Geçerli komut / değişken / içerik tabloları (2 sn önbellek; belge değişince yeniden) */
function index() {
  const H = getHost();
  const doc = H?.doc || null;
  const now = Date.now();
  if (S.index && (S.indexDoc?.deref() ?? null) === doc && now - S.indexAt < 2000) return S.index;
  let commands = [];
  try { const w = hintWords(resolveCommand); commands = currentEntries().map((e) => (w.has(e.name) ? { ...e, words: w.get(e.name) } : e)); } catch { commands = []; }
  // app.lispCommand'ın (src/main.js) karşıladığı, tabloda olmayan adlar: başka komuta düzeltilmez
  for (const [n, label] of [['RESUME', t('Askıdaki betiği sürdür')], ['RSCRIPT', t('Betiği yeniden başlat')], ['SCR', t('Betik çalıştır (.scr)…')], ['VLIDE', '']]) commands.push({ name: n, aliases: [n], label });
  const sysvars = SYSVARS.list().map((e) => ({ name: e.name, desc: e.desc, readOnly: !!e.readOnly }));
  const blocks = doc?.blocks ? [...doc.blocks.keys()].filter((n) => n && !n.startsWith('*') && !/^VC_/.test(n)) : [];
  const layers = doc?.layers ? [...doc.layers.keys()] : [];
  S.index = buildIndex({ commands, sysvars, blocks, layers });
  S.indexAt = now; S.indexDoc = doc && new WeakRef(doc); // kapanan çizim bellekte kalmasın
  return S.index;
}

/** Etkin istem hangi içerik adlarını bekliyor: araç .complete ('layer' | 'block' | dizi) ya da CLAYER değişken istemi */
function contextKinds(tool) {
  if (!tool) return null;
  const c = tool.complete || tool.spec?.complete;
  if (c) return [].concat(c);
  if (tool.name === 'sysvar' && tool.sysvar === 'CLAYER') return ['layer'];
  return null;
}

/** Komut adı (iç ad) → kullanım anahtarı; bilinmiyorsa null */
function usageKeyOf(raw) {
  const H = getHost();
  let up = String(raw ?? '').trim().toUpperCase();
  if (!up) return null;
  const al = H?.app?.aliases?.[up];
  if (al) up = String(al).toUpperCase();
  const name = resolveCommand(al || raw, up);
  if (name === 'cancel') return null;
  if (name.startsWith('symbol:')) return 'block:' + name.slice(7);
  if (isKnownCommand(name)) return name;
  if (SYSVARS.has(up)) return up;
  const bare = up.replace(/^C:/, '');
  try { if (lispRef && [...lispRef.globals.keys()].some((s) => s.name === 'C:' + bare)) return 'lisp:' + bare; } catch { /* yok */ }
  return null;
}
/** Kullanım anahtarı → geçmişte gösterilecek ad (LINE, ZZTOP, OSMODE) */
function displayOf(key, raw) {
  if (!key) return String(raw).trim().toUpperCase();
  if (key.startsWith('block:')) return '-INSERT ' + key.slice(6);
  const it = index().items.find((x) => x.target === key);
  return it?.full || String(raw).trim().toUpperCase();
}
function bump(key) { if (!key) return; S.usage = bumpUsage(S.usage, key); save(K.usage, S.usage); }

// ------------------------------------------------------------------ öneri listesi (DOM)
const $in = () => (HAS_DOM ? document.getElementById('cmdInput') : null);
const $form = () => (HAS_DOM ? document.getElementById('cmdForm') : null);

function hide() {
  clearTimeout(S.delayT);
  S.items = []; S.sel = 0; S.navigated = false; S.shown = false;
  if (S.box) { S.box.classList.add('hidden'); S.box.replaceChildren(); }
  $in()?.setAttribute('aria-expanded', 'false');
  $in()?.removeAttribute('aria-activedescendant');
  renderRecent();
}

function kindLabel(k) { return { command: t('komut'), lisp: t('LISP komutu'), sysvar: t('değişken'), block: t('blok'), layer: t('katman') }[k] || ''; }

function renderList() {
  const el = $in();
  if (!S.box || !el) return;
  const mode = acMode();
  if (!(mode & AC.LIST) || !S.items.length) { if (S.box) { S.box.classList.add('hidden'); S.box.replaceChildren(); } S.shown = false; el.setAttribute('aria-expanded', 'false'); return; }
  const corr = S.items[0].tier === TIER.correct;
  const kids = [];
  if (corr) kids.push(mk('div', { class: 'ac-head', role: 'presentation' }, t('Bunu mu demek istediniz?')));
  S.items.forEach((it, i) => {
    const row = mk('div', { class: 'ac-item' + (i === S.sel ? ' sel' : ''), role: 'option', id: 'ac-opt-' + i, 'aria-selected': String(i === S.sel) });
    const desc = [it.full && it.full !== it.text.replace(/^[_.]+/, '') ? it.full : '', it.kind === 'block' ? t('Bloğu ekle') : it.kind === 'layer' ? t('Geçerli katman yap') : it.label].filter(Boolean).join(' · ');
    row.append(mk('b', {}, it.text), mk('span', { class: 'ac-desc' }, desc));
    if (mode & AC.ICONS) row.append(mk('i', { class: 'ac-badge ac-' + it.kind }, kindLabel(it.kind)));
    row.addEventListener('mousedown', (e) => { e.preventDefault(); S.sel = i; S.navigated = true; if (api.accept()) $form()?.requestSubmit(); });
    kids.push(row);
  });
  S.box.replaceChildren(...kids);
  S.box.classList.remove('hidden');
  S.shown = true;
  el.setAttribute('aria-expanded', 'true');
  el.setAttribute('aria-activedescendant', 'ac-opt-' + S.sel);
  if (S.recent) S.recent.classList.add('hidden');
}
function mk(tag, attrs = {}, text) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}

function onInput(e) {
  S.histIdx = -1;
  const el = $in();
  if (!el) return;
  const H = getHost();
  const ed = H?.editor;
  const mode = acMode();
  const tool = ed?.tool || null;
  const kinds = contextKinds(tool);
  const v = el.value;
  const s = v.trim();
  S.navigated = false;
  if (!(mode & AC.ON) || !s || (!kinds && !isIdle(ed)) || /^[(!]/.test(s)
    || (!kinds && (/[\s,@<"]/.test(s) || /^[-+]?[\d.]/.test(s)))) { hide(); return; }
  clearTimeout(S.delayT);
  const deleting = typeof e?.inputType === 'string' && e.inputType.startsWith('delete');
  const go = () => {
    if (el.value !== v) return; // gecikmede metin değişti
    S.query = s;
    const idx = index();
    S.items = suggest(idx, s, { mode, options: S.opts, usage: S.usage, kinds });
    // öğrenilmiş düzeltme (AutoCorrect) en yakın adaydan önce gelir; Enter onu çalıştırır
    if (!kinds && S.opts.autocorrect) S.items = preferLearned(S.items, idx, s, S.mem, { threshold: S.opts.correctAfter, options: S.opts, mode });
    S.sel = 0;
    renderList();
    // satır içi tamamlama: ilk öneri yazılanla başlıyorsa kalan harfler seçili olarak eklenir (Enter/Boşluk kabul eder)
    const top = S.items[0];
    if ((mode & AC.APPEND) && !deleting && top && top.tier === TIER.prefix && v === s && el.selectionStart === v.length && el.selectionEnd === v.length) {
      const head = top.text.slice(0, s.length);
      if (head.toLocaleUpperCase('tr') === s.toLocaleUpperCase('tr') || head.toUpperCase() === s.toUpperCase()) {
        el.value = s + top.text.slice(s.length);
        el.setSelectionRange(s.length, el.value.length);
      }
    }
  };
  // gecikmede eski liste kalmasın: liste görünmeden Enter yazılanı olduğu gibi çalıştırır (AutoCAD)
  if ((mode & AC.DELAY) && !kinds) { hide(); S.delayT = setTimeout(go, Math.max(0, Number(getSysvar('AUTOCOMPLETEDELAY', AUTOCOMPLETEDELAY_DEFAULT)) || 0) * 1000); }
  else go();
}

function moveSel(d) {
  if (!S.items.length) return;
  S.sel = (S.sel + d + S.items.length) % S.items.length;
  S.navigated = true;
  const el = $in();
  if (el) { el.value = S.items[S.sel].text; el.setSelectionRange(el.value.length, el.value.length); }
  [...(S.box?.querySelectorAll('.ac-item') || [])].forEach((c, i) => { c.classList.toggle('sel', i === S.sel); c.setAttribute('aria-selected', String(i === S.sel)); });
  el?.setAttribute('aria-activedescendant', 'ac-opt-' + S.sel);
  S.box?.querySelector('.ac-item.sel')?.scrollIntoView?.({ block: 'nearest' });
}

/** Yukarı/Aşağı: boşta komut geçmişi, komut içinde önceki girdiler (AutoCAD gibi) */
function historyKey(dir) {
  const el = $in();
  const ed = getHost()?.editor;
  const list = isIdle(ed) ? S.cmdHist : S.inHist;
  if (!el || !list.length) return false;
  if (S.histIdx === -1) S.histDraft = el.value;
  S.histIdx = historyStep(list, S.histIdx, dir);
  el.value = S.histIdx >= 0 ? list[S.histIdx] : S.histDraft;
  el.setSelectionRange(el.value.length, el.value.length);
  return true;
}

function runBlock(name) {
  const H = getHost();
  if (!H?.editor) return;
  H.app.activeSymbol = name;
  H.editor.run('symbol:' + name);
}
function setLayer(name) {
  const H = getHost();
  try { SYSVARS.set('CLAYER', name, { source: 'cmdline', ctx: { editor: H?.editor, app: H?.app, doc: H?.doc } }); toast(t('Geçerli katman: {name}', { name })); }
  catch (err) { toast(err.message, true); }
}

export const api = {
  /** Komut satırı tuşu: öneri listesinde gezinme, Tab, geçmiş. true: işlendi (main.js başka bir şey yapmaz) */
  keydown(e) {
    if (e.isComposing) return false;
    const open = S.shown && S.items.length;
    if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); moveSel(e.key === 'ArrowDown' ? 1 : -1); return true; }
    if (open && e.key === 'Tab') {
      e.preventDefault();
      if (S.navigated) moveSel(e.shiftKey ? -1 : 1); // Tab art arda: sıradaki öneri (AutoCAD)
      else { S.navigated = true; const el = $in(); el.value = S.items[S.sel].text; el.setSelectionRange(el.value.length, el.value.length); }
      return true;
    }
    if (!open && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (historyKey(e.key === 'ArrowUp' ? 1 : -1)) { e.preventDefault(); return true; }
    }
    return false;
  },
  /**
   * Gönderilmeden önce (Enter / Boşluk / öneriye tıklama): seçili öneri, satır içi tamamlama, AutoCorrect.
   * @returns {boolean} false: girdi burada işlendi (blok ekle / katman yap), form gönderilmemeli
   */
  accept() {
    const el = $in();
    if (!el) return true;
    const H = getHost();
    const ed = H?.editor;
    const s = el.value.trim();
    const sel = S.sel, navigated = S.navigated, query = S.query;
    // liste başka bir metin için kurulduysa (yazılan sonradan değişti) kullanılmaz
    const fresh = navigated || foldTr(typedPart(el.value, el.selectionStart, el.selectionEnd)) === foldTr(query);
    const items = S.shown && fresh ? S.items : [];
    hide();
    if (!s) return true;
    const idle = isIdle(ed);
    const kinds = contextKinds(ed?.tool);
    let chosen = null;
    if (items.length && (navigated || (idle && !isKnownInput(index(), s)) || (kinds && items[0].tier <= TIER.prefix))) chosen = items[navigated ? sel : 0];
    if (chosen && !navigated && (chosen.tier === TIER.mid || chosen.tier === TIER.correct) && wordHint(s).length) chosen = null; // MLINE, DIMLINEAR değildir: ileti o işin komutunu söyler
    if (chosen) {
      if (chosen.tier === TIER.correct) {
        const typo = query || s;
        const r = learnCorrection(S.mem, typo, chosen.text.replace(/^[_.]+/, ''), S.opts.correctAfter);
        S.mem = r.mem; save(K.mem, S.mem);
        if (r.auto) toast(t('"{from}" bundan sonra kendiliğinden {to} olarak düzeltilecek (INPUTSEARCHOPTIONS)', { from: typo.toUpperCase(), to: chosen.text }));
      }
      if (idle && chosen.kind === 'block') { pushCmd('-INSERT ' + chosen.name); logLine(promptLine(S.curPrompt, s)); S.answered = true; el.value = ''; runBlock(chosen.name); return false; }
      if (idle && chosen.kind === 'layer') { pushCmd(s); logLine(promptLine(S.curPrompt, s)); S.answered = true; el.value = ''; setLayer(chosen.name); bump('layer:' + chosen.name); return false; }
      el.value = chosen.text;
      return true;
    }
    if (idle && S.opts.autocorrect && !isKnownInput(index(), s) && /^[_.]?[\p{L}][\p{L}\p{N}_\-]*$/u.test(s)) {
      const to = autoCorrected(S.mem, s.replace(/^[_.]+/, ''), S.opts.correctAfter);
      if (to) { el.value = (s.match(/^[_.]+/) || [''])[0] + to; toast(t('{from} → {to} (otomatik düzeltme)', { from: s.toUpperCase(), to })); }
    }
    return true;
  },
  hide,
  /** F2 geçmiş penceresini aç/kapat */
  openHistory: () => openWin(),
  /** Etkin isteme düşen bilgi satırı: "Nesneleri seçin: 2 bulundu, toplam 5" (Ü3.2) */
  answer(text) { logLine(S.answered ? text : promptLine(S.curPrompt || idlePrompt(), text)); S.answered = true; },
  /** Testler / öteki birimler için */
  state: () => ({ items: S.items.slice(), sel: S.sel, shown: S.shown, cmdHist: S.cmdHist.slice(), inHist: S.inHist.slice(), lines: S.lines.slice(), logOn: S.logOn }),
};

function pushCmd(v) { S.cmdHist = pushHistory(S.cmdHist, v, COMMAND_HISTORY_MAX); save(K.hist, S.cmdHist); S.histIdx = -1; }
function pushInput(v) {
  const max = Number(getSysvar('CMDINPUTHISTORYMAX', CMDINPUTHISTORYMAX_DEFAULT)) | 0;
  if (max <= 0) return;
  S.inHist = pushHistory(S.inHist, v, max); save(K.input, S.inHist); S.histIdx = -1;
}

// ------------------------------------------------------------------ geçmiş satırları, F2 penceresi, günlük
const idlePrompt = () => t('Komut:');

function logLine(text, kind = 'line') {
  const s = String(text ?? '').replace(/\s+$/, '');
  if (!s) return;
  pushLine(S.lines, { text: s, kind, time: Date.now() });
  api.onLine?.({ text: s, kind }); // Ü5.1: yapışık / yüzen komut satırı paleti
  if (S.logOn) queueLog(s);
  renderRecent(true);
  if (S.win && !S.win.hidden) appendWin({ text: s, kind });
}

function onPromptChange(p) {
  const prev = S.curPrompt;
  if (p === prev) { S.answered = false; return; } // aynı istem yeniden soruldu (ÇİZGİ: sonraki nokta)
  if (prev && !S.answered && prev !== idlePrompt()) logLine(prev, 'prompt');
  S.curPrompt = p; S.answered = false;
}

function onSubmit(e) {
  if (e.target?.id !== 'cmdForm') return;
  const el = $in();
  if (!el) return;
  const v = el.value;
  const s = v.trim();
  const ed = getHost()?.editor;
  const inTool = !!ed && answersPrompt(ed, s);
  logLine(promptLine(S.curPrompt || idlePrompt(), s), 'input');
  S.answered = true;
  if (!s) return;
  if (inTool) pushInput(s); else pushCmd(s);
  S.inSubmit = true;
  setTimeout(() => { S.inSubmit = false; }, 0);
}

/** editor.run sarmalayıcısı: araç çubuğu / menü komutları da geçmişe, kullanım sayısına ve günlüğe girer */
function wrapRun(ed) {
  if (!ed || ed.__cmdlineWrapped) return;
  const orig = ed.run.bind(ed);
  ed.__cmdlineWrapped = true;
  ed.run = function run(raw, ...rest) {
    const key = usageKeyOf(raw);
    const typed = S.inSubmit;
    // "Bilinmeyen komut" iletisini yakala: yazım hatası önerisi eklenir (LISP / APPLOAD gibi yolları editor.run çözer)
    const app = ed.app;
    const am = typeof app?.message === 'function' ? app.message : null;
    let last = null, r;
    if (am) app.message = (m, err, ...x) => { last = { m, err }; return am.call(app, m, err, ...x); };
    try { r = orig(raw, ...rest); } finally { if (am && app.message !== am) app.message = am; }
    if (ed.pendingCommand && ed.pendingCommand === resolveCommand(raw)) return r; // seçim bekleniyor; çalışınca sayılır
    if (key) {
      bump(key);
      if (!typed) { const d = displayOf(key, raw); pushCmd(d); logLine(promptLine(idlePrompt(), '_' + d), 'input'); }
    } else if (last?.err && S.opts.autocorrect) {
      const up = String(raw ?? '').trim().toUpperCase();
      const shown = String(app?.aliases?.[up] || up).toUpperCase();
      if (last.m === t('Bilinmeyen komut: "{cmd}"', { cmd: shown })) {
        const hint = wordHint(shown);
        if (hint.length) { toast(t('Bilinmeyen komut: "{cmd}". Bu iş için: {list}', { cmd: shown, list: hint.map(shownCommand).join(', ') }), true); return r; }
        const c = corrections(index(), shown, { options: acMode() & AC.NOSYSVARS ? { ...S.opts, sysvars: false } : S.opts, usage: S.usage, limit: 3 });
        if (c.length) toast(t('Bilinmeyen komut: "{cmd}". Bunu mu demek istediniz: {list}?', { cmd: shown, list: c.map((x) => x.text).join(', ') }), true);
      }
    }
    return r;
  };
}

// ---- son N satır (CLIPROMPTLINES)
function renderRecent(bumpShow = false) {
  if (!S.recent) return;
  const n = Number(getSysvar('CLIPROMPTLINES', CLIPROMPTLINES_DEFAULT)) | 0;
  if (n <= 0 || !S.lines.length || S.shown) { S.recent.classList.add('hidden'); return; }
  if (!bumpShow && S.recent.classList.contains('hidden')) return;
  S.recent.replaceChildren(...S.lines.slice(-n).map((l) => mk('div', { class: 'cr-line cr-' + l.kind }, l.text)));
  S.recent.classList.remove('hidden', 'faded');
  clearTimeout(S.recentT);
  S.recentT = setTimeout(() => S.recent?.classList.add('faded'), 12000);
}

// ---- F2 penceresi
function openWin(on = null) {
  if (!HAS_DOM) return;
  if (!S.win) buildWin();
  const show = on == null ? S.win.hidden : !!on;
  S.win.hidden = !show;
  if (show) { fillWin(); S.win.querySelector('.chw-q')?.focus(); }
  else $in()?.focus();
}
function buildWin() {
  const w = mk('section', { class: 'cmd-hist-win', role: 'dialog', 'aria-label': t('Komut geçmişi') });
  w.hidden = true;
  const q = mk('input', { class: 'chw-q', type: 'search', placeholder: t('Geçmişte ara…'), 'aria-label': t('Geçmişte ara') });
  const count = mk('span', { class: 'chw-count', 'aria-live': 'polite' });
  const btn = (label, fn, title) => { const b = mk('button', { class: 'btn small', type: 'button', title: title || label }, label); b.addEventListener('click', fn); return b; };
  const head = mk('div', { class: 'chw-head' });
  head.append(mk('b', {}, t('Komut geçmişi (F2)')), q, count,
    btn(t('Kopyala'), () => copyHistory(), t('Tüm geçmişi kopyala (COPYHIST)')),
    btn(t('Günlük'), () => logAction(), t('Komut günlüğü dosyası (LOGFILEON / LOGFILEOFF)')),
    btn('×', () => openWin(false), t('Kapat (F2 / Esc)')));
  const body = mk('pre', { class: 'chw-body', tabindex: '0' });
  w.append(head, body);
  q.addEventListener('input', () => fillWin());
  w.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); openWin(false); }
    if (e.key === 'F2') { e.preventDefault(); e.stopPropagation(); openWin(false); }
  });
  document.body.append(w);
  S.win = w;
}
function fillWin() {
  if (!S.win) return;
  const q = S.win.querySelector('.chw-q').value;
  const body = S.win.querySelector('.chw-body');
  const idx = q.trim() ? searchLines(S.lines, q) : S.lines.map((_, i) => i);
  body.replaceChildren(...idx.map((i) => lineEl(S.lines[i])));
  S.win.querySelector('.chw-count').textContent = q.trim() ? t('{n} / {total} satır', { n: idx.length, total: S.lines.length }) : t('{total} satır', { total: S.lines.length });
  body.scrollTop = body.scrollHeight;
}
function lineEl(l) { return mk('div', { class: 'chw-line chw-' + l.kind }, l.text); }
function appendWin(l) {
  const q = S.win.querySelector('.chw-q').value;
  if (q.trim()) { fillWin(); return; }
  const body = S.win.querySelector('.chw-body');
  const atEnd = body.scrollTop + body.clientHeight >= body.scrollHeight - 4;
  body.append(lineEl(l));
  while (body.childElementCount > S.lines.length) body.firstElementChild.remove();
  if (atEnd) body.scrollTop = body.scrollHeight;
  S.win.querySelector('.chw-count').textContent = t('{total} satır', { total: S.lines.length });
}
async function copyHistory() {
  const text = S.lines.map((l) => l.text).join('\n');
  try { await navigator.clipboard.writeText(text); toast(t('Komut geçmişi kopyalandı ({n} satır)', { n: S.lines.length })); }
  catch { toast(t('Kopyalanamadı — F2 penceresinde seçip Ctrl+C ile kopyalayın'), true); }
}

// ---- günlük dosyası
function logLocation() { return desktop() ? (S.logDir ? S.logDir.replace(/[\\/]+$/, '') + (S.logDir.includes('\\') ? '\\' : '/') : '') + S.logName : t('tarayıcı deposu ({name})', { name: S.logName }); }
function drawingName() { return getHost()?.app?.fileName || 'Drawing1.dwg'; }
function startLog() {
  if (S.logOn) return;
  S.logOn = true;
  S.logName = logBaseName(drawingName()) + '.log';
  queueLog('\n' + logHeader(new Date(), drawingName()));
}
function stopLog() {
  if (!S.logOn) return;
  flushLog();
  S.logOn = false;
}
function queueLog(s) {
  S.logBuf.push(s);
  if (!S.logT) S.logT = setTimeout(flushLog, 1500);
}
async function flushLog() {
  clearTimeout(S.logT); S.logT = 0;
  if (!S.logBuf.length) return;
  const text = S.logBuf.join('\n') + '\n';
  S.logBuf = [];
  const D = desktop();
  if (D) {
    try { const r = await D.call('cmdlog', 'append', { name: drawingName(), text }); if (r?.file) S.logName = r.file; }
    catch (err) { toast(t('Komut günlüğü yazılamadı: {msg}', { msg: err?.message || err }), true); }
    return;
  }
  let all = (load(K.weblog) || '') + text;
  if (all.length > WEBLOG_MAX) all = all.slice(all.length - WEBLOG_MAX);
  save(K.weblog, all);
}
async function logAction() {
  if (!S.logOn) { setLogMode(1); return; }
  if (desktop()) { await flushLog(); toast(t('Komut günlüğü: {file}', { file: logLocation() })); return; }
  await flushLog();
  const H = getHost();
  const text = load(K.weblog) || '';
  if (!text) { toast(t('Günlük boş'), true); return; }
  try { await H?.saveBlob?.(S.logName || 'Drawing1.log', text, 'text/plain', [{ name: t('Günlük dosyası'), extensions: ['log'] }]); }
  catch (err) { toast(err?.message || String(err), true); }
}

// ------------------------------------------------------------------ INPUTSEARCHOPTIONS
async function optionsDialog() {
  const H = getHost();
  if (!H?.openDlg) return;
  const mode = acMode();
  const o = { ...S.opts };
  const cb = (label, on, hint) => {
    const i = mk('input', { type: 'checkbox' });
    i.checked = !!on;
    const l = mk('label', { class: 'isr-row', title: hint || '' });
    l.append(i, document.createTextNode(' ' + label));
    return { el: l, get: () => i.checked };
  };
  const num = (label, v, min, max, step = 1) => {
    const i = mk('input', { type: 'number', ...(numLang() ? { lang: numLang() } : {}), min: String(min), max: String(max), step: String(step), style: 'width:5em' });
    i.value = String(v);
    const l = mk('label', { class: 'isr-row' });
    l.append(document.createTextNode(label + ' '), i);
    return { el: l, get: () => sayi(i.value) ?? v };
  };
  const res = await H.openDlg((f, resolve, close) => {
    const on = cb(t('Otomatik tamamlamayı etkinleştir'), mode & AC.ON);
    const app = cb(t('Satır içinde tamamla (önerinin kalanını seçili ekle)'), mode & AC.APPEND);
    const list = cb(t('Öneri listesini göster'), mode & AC.LIST);
    const icons = cb(t('Türü göster (komut, değişken, blok, katman)'), mode & AC.ICONS);
    const mid = cb(t('Komut adının ortasında da ara (ör. "SPACE" → PSPACE, MSPACE)'), o.midstring);
    const delay = cb(t('Öneri listesini geciktir'), mode & AC.DELAY);
    const delaySec = num(t('Gecikme (sn)'), Number(getSysvar('AUTOCOMPLETEDELAY', AUTOCOMPLETEDELAY_DEFAULT)), 0, 10, 0.1);
    const usage = cb(t('Önerileri kullanım sıklığına göre sırala'), o.usageSort);
    const corr = cb(t('Komut yazım hatalarını düzelt (AutoCorrect)'), o.autocorrect);
    const after = num(t('Aynı düzeltme kaç kez seçilince kendiliğinden düzeltilsin'), o.correctAfter, 1, 10);
    const sv = cb(t('Sistem değişkenlerini ara'), o.sysvars && !(mode & AC.NOSYSVARS));
    const content = cb(t('İçerik ara: bloklar (seçince eklenir)'), o.content && o.blocks);
    const layers = cb(t('İçerik ara: katmanlar (seçince geçerli olur)'), o.content && o.layers);
    const learned = Object.entries(S.mem);
    const memList = mk('div', { class: 'isr-mem' });
    const fillMem = () => {
      const rows = Object.entries(S.mem);
      memList.replaceChildren(...(rows.length ? rows.map(([k, v]) => {
        const r = mk('div', { class: 'isr-memrow' });
        const del = mk('button', { class: 'btn small', type: 'button', 'aria-label': t('{from} düzeltmesini sil', { from: k }) }, '×');
        del.addEventListener('click', () => { const m = { ...S.mem }; delete m[k]; S.mem = m; save(K.mem, S.mem); fillMem(); });
        r.append(mk('span', {}, `${k} → ${v.to} (${v.n}/${S.opts.correctAfter})`), del);
        return r;
      }) : [mk('div', { class: 'muted' }, t('Henüz öğrenilmiş düzeltme yok'))]));
    };
    fillMem();
    const clr = mk('button', { class: 'btn small', type: 'button' }, t('Kullanım sayılarını ve geçmişi sıfırla'));
    clr.addEventListener('click', () => { S.usage = {}; S.cmdHist = []; S.inHist = []; save(K.usage, {}); save(K.hist, []); save(K.input, []); toast(t('Kullanım sayıları ve geçmiş sıfırlandı')); });
    const ok = mk('button', { class: 'btn primary', type: 'button' }, t('Tamam'));
    const cancel = mk('button', { class: 'btn', type: 'button' }, t('Vazgeç'));
    ok.addEventListener('click', () => {
      resolve({
        mode: (on.get() ? AC.ON : 0) | (app.get() ? AC.APPEND : 0) | (list.get() ? AC.LIST : 0) | (icons.get() ? AC.ICONS : 0) | (sv.get() ? 0 : AC.NOSYSVARS) | (delay.get() ? AC.DELAY : 0),
        delay: delaySec.get(),
        opts: normalizeSearchOptions({ ...o, usageSort: usage.get(), autocorrect: corr.get(), correctAfter: after.get(), sysvars: sv.get(), midstring: mid.get(), content: content.get() || layers.get(), blocks: content.get(), layers: layers.get() }),
      });
      close();
    });
    cancel.addEventListener('click', () => { resolve(null); close(); });
    const actions = mk('div', { class: 'actions' });
    actions.append(clr, mk('span', { style: 'flex:1' }), cancel, ok);
    f.append(mk('h2', {}, t('Giriş arama seçenekleri')),
      on.el, app.el, list.el, icons.el, mid.el, usage.el, delay.el, delaySec.el,
      mk('h3', {}, t('AutoCorrect')), corr.el, after.el,
      mk('h3', {}, t('Aranacak kaynaklar')), sv.el, content.el, layers.el,
      mk('h3', {}, t('Öğrenilen düzeltmeler ({n})', { n: learned.length })), memList, actions);
  });
  if (!res) return;
  try {
    SYSVARS.set('AUTOCOMPLETEMODE', res.mode, { source: 'dialog' });
    SYSVARS.set('AUTOCOMPLETEDELAY', Math.max(0, Math.min(10, Number.isFinite(res.delay) ? res.delay : AUTOCOMPLETEDELAY_DEFAULT)), { source: 'dialog' });
  } catch (err) { toast(err.message, true); }
  S.opts = res.opts; save(K.opts, S.opts);
}

// ------------------------------------------------------------------ CSS ve bağlantı
const CSS = `
.autocomplete { max-height: min(46vh, 380px); overflow-y: auto; max-width: min(620px, calc(100vw - 100px)); }
.ac-item .ac-desc { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; }
.ac-badge { font-style: normal; font-size: 10.5px; padding: 0 5px; border-radius: 4px; border: 1px solid var(--line); color: var(--muted); white-space: nowrap; align-self: center; }
.ac-badge.ac-sysvar { color: var(--accent2); } .ac-badge.ac-block, .ac-badge.ac-layer { color: var(--link); }
.ac-head { padding: 4px 9px 2px; font-size: 11.5px; color: var(--muted); }
.cmd-recent { position: absolute; bottom: calc(100% + 6px); left: 0; max-width: min(760px, calc(100vw - 24px)); pointer-events: none; z-index: 30;
  background: var(--bg2); border-radius: 6px; padding: 3px 8px; font: 12px var(--font-mono); transition: opacity .6s; }
.cmd-recent.faded { opacity: 0; }
.cmd-recent .cr-line { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--muted); }
.cmd-recent .cr-err, .cmd-hist-win .chw-err { color: var(--danger); }
/* Model/pafta sekmelerini ve sol araç çubuğunu örtmesin */
body:has(#layoutTabs:not(.hidden)) .cmd-recent { bottom: calc(100% + 50px); }
@media (min-width: 901px) { body:not(.clean-screen) .cmd-recent { left: 92px; max-width: min(760px, calc(100vw - 480px)); } }
.cmd-hist-win { position: fixed; left: 8px; right: 8px; bottom: 64px; height: min(42vh, 420px); z-index: 60; display: flex; flex-direction: column;
  background: var(--bg2); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 10px 30px rgba(0,0,0,.45); }
.cmd-hist-win[hidden] { display: none; }
.cmd-hist-win .chw-head { display: flex; gap: 8px; align-items: center; padding: 6px 8px; border-bottom: 1px solid var(--line); }
.cmd-hist-win .chw-q { flex: 1; min-width: 8em; }
.cmd-hist-win .chw-count { font-size: 11.5px; color: var(--muted); white-space: nowrap; }
.cmd-hist-win .chw-body { flex: 1; margin: 0; padding: 6px 10px; overflow: auto; font: 12.5px var(--font-mono); user-select: text; -webkit-user-select: text; white-space: pre-wrap; }
.cmd-hist-win .chw-prompt { color: var(--muted); }
.isr-row { display: block; margin: 4px 0; }
.isr-mem { max-height: 140px; overflow: auto; font-family: var(--font-mono); font-size: 12px; }
.isr-memrow { display: flex; gap: 8px; align-items: center; justify-content: space-between; }
[dir="rtl"] .cmd-recent { left: auto; right: 0; direction: ltr; }
`;

function attach(H) {
  if (!HAS_DOM) return;
  const form = $form(), el = $in();
  if (!form || !el || form.__cmdlineAttached) return;
  form.__cmdlineAttached = true;
  if (!document.getElementById('cmdline-ac-css')) { const st = document.createElement('style'); st.id = 'cmdline-ac-css'; st.textContent = CSS; document.head.append(st); }
  S.box = mk('div', { class: 'autocomplete hidden', role: 'listbox', id: 'cmdAcList', 'aria-label': t('Komut önerileri') });
  S.recent = mk('div', { class: 'cmd-recent hidden', 'aria-hidden': 'true' });
  form.append(S.recent, S.box);
  el.setAttribute('role', 'combobox');
  el.setAttribute('aria-autocomplete', 'both');
  el.setAttribute('aria-controls', 'cmdAcList');
  el.setAttribute('aria-expanded', 'false');
  el.addEventListener('input', onInput);
  el.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== el) hide(); }, 150));
  document.addEventListener('submit', onSubmit, true); // main.js gönderim işleyicisinden önce (yakalama evresi)
  // istemler eşzamanlı izlenir (sıra korunur): app.prompt sarılır
  S.curPrompt = document.getElementById('cmdPrompt')?.textContent || idlePrompt();
  const op = H.app.prompt;
  if (typeof op === 'function' && !op.__cmdline) {
    const wrapped = function prompt(msg, ...rest) { try { onPromptChange(String(msg ?? '')); } catch { /* günlük hatası istemi bozmasın */ } return op.call(this, msg, ...rest); };
    wrapped.__cmdline = true;
    H.app.prompt = wrapped;
  }
  const toastEl = document.getElementById('toast');
  if (toastEl && typeof MutationObserver === 'function') {
    new MutationObserver((recs) => { for (const n of recs.flatMap((r) => [...r.addedNodes])) if (n.textContent) logLine(n.textContent, n.className === 'err' ? 'err' : 'msg'); }).observe(toastEl, { childList: true });
  }
  window.addEventListener('keydown', (e) => {
    if (document.getElementById('dlg')?.open) return;
    const a = document.activeElement;
    const typingElsewhere = a && a !== el && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable) && !S.win?.contains(a);
    if (e.key === 'F2' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && !typingElsewhere) { e.preventDefault(); openWin(); return; }
    // tuval odağında Yukarı/Aşağı: komut satırına geçip geçmişi getirir (AutoCAD)
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (!a || a === document.body || a.id === 'cad')) {
      el.focus();
      if (historyKey(e.key === 'ArrowUp' ? 1 : -1)) e.preventDefault();
    }
  });
  window.addEventListener('beforeunload', () => { if (S.logOn) flushLog(); });
  H.app.cmdline = api;
  if (Number(getSysvar('LOGFILEMODE', 0)) === 1) startLog();
  const D = desktop();
  if (D) D.call('cmdlog', 'info', null).then((r) => { S.logDir = r?.dir || ''; }).catch(() => {});
}

registerInit((H) => {
  if (!H?.editor || !H?.app) return;
  wrapRun(H.editor);
  H.app.cmdline = api;
  attach(H);
});
