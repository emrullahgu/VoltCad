// Komut motoru: AutoLISP (command ...) çağrıları ve .scr betikleri için AutoCAD komut satırı sözdizimi
import { Ename, PickSet, PAUSE, LispError, toNum, toPoint, show, commentEnd } from './lisp.js';
import { SCRIPT_CMDS, setNamed } from './cmdscript.js';
import { closestSnap } from './lispsnap.js';
import { LISP_VARS } from './lispvars.js';
import { commitBlocks } from './block/core.js';
import { erasing } from './oops.js';
import { runUndoTokens, mergeSince, isGroupOpen, holdSteps, releaseSteps } from './undomem.js';
import { parseModeList, parseOverride } from './snaps.js';
import { parseOnOff, parseSnapGridOpt } from './tracking.js'; // Ü1.8
import { SYSVARS } from './sysvars.js';
import { isTransparentInput } from './cmdline/transparent.js';
import { registry as EXT } from './ext-api.js';
import { t, tn } from './i18n.js';
import { parseCoord, coordPoint } from './cmdline/coord.js';
import { unitsOf, convertInput, plainNumber } from './units.js'; // UNITS
import { SELECT_KW, allIds, lastId, groupIds } from './selectobj.js'; // Ü3.2
import { matchKeyword } from './prompt.js';
import { addArea } from './selection.js'; // Ü3.4
import { polySelect, ptsBox } from './selectgeom.js';
import { pgpState, lookupDefault, upName } from './cmdline/pgp.js'; // Ü1.3

const D2R = Math.PI / 180;
/** .scr metnini belirteçlere ayırır: boşluk/satır sonu = Enter; (...) LISP ifadesi tek belirteç */
export function parseScript(text) {
  const toks = [], at = []; // at[k]: k. belirtecin metindeki yeri (LISP ve tırnaklı belirteçte ~yer)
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
        if (c === ';') { j = commentEnd(lines, j); continue; }
        if (c === '"') inStr = true; else if (c === '(') depth++; else if (c === ')') { depth--; if (depth === 0) break; }
      }
      toks.push({ lisp: lines.slice(i, j + 1) }); at.push(~i);
      i = j + 1;
      if (lines[i] === ' ' || lines[i] === '\n') i++;
      continue;
    }
    if (ch === ' ' || ch === '\n') { at.push(i - cur.length); toks.push(cur); cur = ''; i++; continue; }
    if (cur === '' && ch === '"') { // tırnaklı değer ("Oda planı.dwg"): içindeki boşluk Enter sayılmaz; tırnaklar değere girmez
      const j = lines.indexOf('"', i + 1), nl = lines.indexOf('\n', i);
      const after = lines[j + 1];
      if (j > i && (nl < 0 || j < nl) && (after === undefined || after === ' ' || after === '\n')) {
        toks.push(lines.slice(i + 1, j)); at.push(~i); i = j + 2; continue;
      }
    }
    cur += ch; i++;
  }
  if (cur) { at.push(i - cur.length); toks.push(cur); }
  toks.forEach((s, k) => { if (typeof s === 'string' && at[k] >= 0 && /^![^!()'",;]+$/.test(s)) toks[k] = { lisp: s.slice(1) }; }); // !ad: LISP değişkeninin değeri (yazı isteminde düz metindir: at[k] ≥ 0)
  Object.defineProperty(toks, 'lines', { value: { src: lines, at } });
  return toks;
}

const LINES = new WeakMap(); // belirteç kuyruğu → {src, at}: yazı isteminde satırın kalanı (kuyruk yalnız baştan tüketilir)
const keepLines = (from, q) => { const l = from.lines || LINES.get(from); if (l) LINES.set(q, l); return q; };

export class CommandEngine {
  /** host: { doc, editor, app, getPoint(prompt, base), getSelection(prompt), evalLisp(src), runLispCommand(name), lastPoint, prevSelection } */
  constructor(host) { this.host = host; this.q = []; }

  get doc() { return this.host.doc; }
  get ed() { return this.host.editor; }

  /** Ü1.1: Esc çalışan betiği keser (sıradaki belirteçte "*İptal*"); iç içe çalıştırmaların hepsi durur */
  abort() { if (this.depth) this.aborted = true; }
  get running() { return (this.depth | 0) > 0; }

  async run(tokens, own = false) {
    const saved = this.q, myQ = this.q = own ? tokens : keepLines(tokens, [...tokens]), cmd = this.inCmd; // own: kuyruk paylaşılır (artımlı oturum, betik)
    this.inCmd = 0;
    this.depth = (this.depth | 0) + 1;
    let tick = Date.now();
    try {
      while (this.q.length) {
        if (this.aborted) throw Object.assign(new LispError('*İptal*'), { lispCancel: true });
        // uzun betik olay döngüsünü kilitlemesin: ~50 ms'de bir nefes (Esc tuşu işlenebilsin)
        if (Date.now() - tick > 50) { await new Promise((r) => setTimeout(r, 0)); tick = Date.now(); if (this.aborted) continue; }
        const tk = this.q.shift();
        if (tk == null || tk === '') continue;
        if (typeof tk === 'object' && tk.lisp) { await this.oneStep(() => this.withFeed(() => this.host.evalLisp(tk.lisp))); this.q = myQ; if (this.script?.q === myQ) this.markScript(); continue; } // ifadenin bütün değişiklikleri tek geri alma adımı
        if (typeof tk !== 'string') throw new LispError(t('komut adı bekleniyordu: {tok}', { tok: show(tk) }));
        try { this.inCmd = 1; if (this.sess?.q === myQ) this.sess.cmd = this.opt(tk).replace(/^['-]+/, ''); this.host.onCommand?.('start', tk); await this.oneStep(() => this.exec(tk)); this.host.onCommand?.('end', tk); if (this.script?.q === myQ) this.markScript(); } catch (err) { this.host.onCommand?.(err?.scrCancel || err?.lispCancel ? 'cancel' : 'fail', tk); if (!err?.scrCancel) throw err; } finally { this.inCmd = 0; this.q = myQ; } // d2x/actrec: "^C" yalnız o komutu iptal eder
      }
    } finally {
      this.q = saved; this.inCmd = cmd;
      this.depth--;
      if (!this.depth) this.aborted = false;
    }
  }

  // ---------------------------------------------------------------- artımlı (command …) oturumu
  // AutoLISP'te bir komut birden çok (command …) çağrısına bölünebilir: belirteçler bitince komut askıda kalır, denetim
  // LISP'e döner ve sonraki çağrı aynı komutu sürdürür. LISP bitince komut kullanıcıya bırakılır.
  /** (command …) — host.lispCommand. Argümansız ya da tek nil: askıdaki komutu iptal eder (Esc) */
  async lispCommand(args) {
    let S = this.sess;
    if (S?.busy) S = null; // komut içinden değerlendirilen LISP: kendi oturumu
    if (!args.length || (args.length === 1 && args[0] == null)) { await this.cancelCommand(); return; }
    const outer = this.q;
    if (!S) {
      S = { q: [...args], up: this.sess, outer, nested: !!this.inCmd, busy: true };
      this.sess = S; this.q = S.q;
      S.idle = new Promise((r) => { S.onIdle = r; });
      S.done = this.run(S.q, true).finally(() => { S.over = true; if (this.sess === S) this.sess = S.up; });
      S.done.catch(() => {});
    } else this.resume(S, args);
    await this.settle(S, outer);
  }
  resume(S, args = []) { S.q.push(...args); this.q = S.q; S.busy = true; S.idle = new Promise((r) => { S.onIdle = r; }); const w = S.wake; S.wake = null; w?.(); }
  async settle(S, outer) { try { await Promise.race([S.done, S.idle]); } finally { this.q = outer; } }
  /** Askıdaki oturumda yeni belirteç bekler. false: oturum değil ya da LISP bitti (belirteç gelmeyecek) */
  async more() {
    const S = this.sess;
    if (!S || S.q !== this.q || S.closed) return false;
    const cmd = this.inCmd, name = this.name;
    S.busy = false; this.inCmd = S.nested ? cmd : 0; S.onIdle();
    await new Promise((r) => { S.wake = r; });
    this.inCmd = cmd; this.name = name;
    if (S.cancelled) throw Object.assign(new LispError('*İptal*'), { scrCancel: true });
    return S.q.length > 0;
  }
  /** Komut askıda mı ya da ekranda etkin bir araç var mı (CMDACTIVE) */
  commandActive() { const tl = this.ed?.tool; return !!(this.sess && !this.sess.busy) || !!(tl && tl.name !== 'lispask'); }
  commandName() { return this.sess && !this.sess.busy ? this.sess.cmd || '' : String(this.ed?.tool?.name || '').toUpperCase(); }
  /** LISP'in en dış çağrısı bitti: askıdaki komutu kullanıcı (betikte: sıradaki belirteçler) tamamlar */
  async endCommand() {
    for (let S = this.sess; S && !S.busy; S = this.sess) {
      const outer = this.q;
      if (this.script && S.outer === this.script.q && !S.nested) S.q.push(...this.script.q.splice(0));
      this.resume(S); S.closed = true;
      try { await S.done; } catch (err) { if (!err?.lispCancel && !err?.scrCancel) throw err; } finally { this.q = outer; }
    }
  }
  /** Askıdaki komutu iptal eder */
  async cancelCommand() {
    const S = this.sess; if (!S || S.busy) return;
    const outer = this.q; S.cancelled = true; this.resume(S);
    try { await S.done; } catch { /* iptal */ } finally { this.q = outer; }
  }

  // ---------------------------------------------------------------- betik: DELAY, RSCRIPT, RESUME
  /** .scr betiğini çalıştırır; Esc ya da hata betiği askıya alır, RESUME kaldığı yerden sürdürür */
  async runScript(tokens, name = '') { const S = { tokens: keepLines(tokens, [...tokens]), q: keepLines(tokens, [...tokens]), name }; this.lastScript = S; return this.playScript(S); }
  async playScript(S) {
    const up = this.script; this.script = S; this.suspended = null; this.markScript();
    try { await this.oneStep(() => this.run(S.q, true)); } catch (err) { if (!err?.lispCancel) this.markScript(); if (S.q.length) this.suspended = S; throw err; } finally { this.script = up || null; } // betik tek geri alma adımıdır (AutoCAD)
  }
  /** RSCRIPT: çalışan betiği baştan başlatır (sürekli gösteri: DELAY + RSCRIPT); betik yoksa sonuncuyu yeniden oynatır */
  async restartScript() {
    if (this.script) { if (this.q !== this.script.q) throw new LispError(t('RSCRIPT yalnız betik içinde kullanılır')); this.q.splice(0, this.q.length, ...this.script.tokens); return; }
    if (!this.lastScript) throw new LispError(t('Yeniden başlatılacak betik yok'));
    await this.runScript(this.lastScript.tokens, this.lastScript.name);
  }
  async resumeScript() {
    if (this.script) return; // betik zaten sürüyor
    if (!this.suspended) throw new LispError(t('Sürdürülecek betik yok'));
    const { doc, stack, name } = this.suspended.at; // kalan komutlar (ERASE ALL…) başka çizimde ya da yeniden yüklenen dosyada çalışmaz
    if (doc.deref() !== this.doc || stack.deref() !== this.doc?.undoStack) throw new LispError(t('Betik başka bir çizimde askıya alındı ({name}). Sürdürmek için o çizime geçin; çizim kapatıldıysa ya da yeniden açıldıysa betiği baştan çalıştırın.', { name }));
    await this.playScript(this.suspended);
  }
  /** Betiğin o an çalıştığı çizim; her komuttan sonra yenilenir (betik OPEN / NEW ile çizim değiştirebilir). Zayıf başvuru: kapatılan çizim bellekte kalmaz */
  markScript() { const D = this.doc; this.script.at = { doc: new WeakRef(D), stack: new WeakRef(D.undoStack), name: this.host.app?.fileName || D.name || t('adsız') }; }
  /** Esc ile kesilebilen bekleme (ms, en çok 32767 — AutoCAD) */
  async delay(ms) {
    const end = Date.now() + Math.min(32767, Math.max(0, Number(ms) || 0));
    for (let left; (left = end - Date.now()) > 0;) { if (this.aborted) throw Object.assign(new LispError('*İptal*'), { lispCancel: true }); await new Promise((r) => setTimeout(r, Math.min(50, left))); }
  }

  // ---------------------------------------------------------------- betikten başlatılan LISP'e girdi
  /** Betikteki c:KOMUT ya da (ifade) içindeki getpoint / getstring sıradaki belirteci alır; undefined → kullanıcıya sor */
  async fed() { const q = this.feedQ; if (!q?.length) return undefined; let tk = q.shift(); if (tk?.lisp) { this.feedQ = null; try { tk = await this.host.evalLisp(tk.lisp); } finally { this.feedQ = q; } } return tk === PAUSE ? undefined : tk; }
  /** LISP konağının giriş işlevlerini betik belirteçleriyle besler: {getPoint, getString, getSelection} */
  feeds(h) {
    return {
      getPoint: async (prompt, base, ig, txt, picking) => { const tk = await this.fed(); if (tk === undefined) return h.getPoint(prompt, base, ig, txt, picking); if (this.isEnd(tk)) return null; if (Array.isArray(tk)) return this.inW(toPoint(tk)); if (typeof tk !== 'string') return String(tk); try { return this.parsePoint(tk, base); } catch (err) { if (txt || ig?.kw?.length) return tk; throw err; } },
      getString: async (prompt, spaces) => { const tk = await this.fed(); return tk === undefined ? h.getString(prompt, spaces) : tk == null ? '' : String(tk); },
      getSelection: async (prompt) => { const q = this.feedQ; if (!q?.length) return h.getSelection(prompt); const s = this.q; this.q = q; try { return await this.selection(); } finally { this.q = s; } },
    };
  }
  async withFeed(fn) { const f = this.feedQ; this.feedQ = this.q; try { return await fn(); } finally { this.feedQ = f; } }

  // ---------------------------------------------------------------- belirteç okuma
  /** LISP / betik noktası geçerli UCS'dedir (AutoCAD); motor içinde ve ekrandan alınan noktada hep dünya koordinatı kullanılır */
  inW(p) { const ed = this.ed; return ed?.ucs && ed.toW ? [...ed.toW(p), p[2] || 0] : p; }
  /** Dünya yer değiştirmesinin / noktasının UCS bileşenleri */
  uVec(a, b) { const v = [b[0] - a[0], b[1] - a[1]], w = this.ucsA; return w ? [v[0] * Math.cos(w) + v[1] * Math.sin(w), v[1] * Math.cos(w) - v[0] * Math.sin(w)] : v; }
  /** UCS X ekseninin açısı (radyan) */
  get ucsA() { return this.ed?.ucs?.a || 0; }
  async peek() { while (!this.q.length) if (!(await this.more())) return this.sess?.q === this.q ? PAUSE : undefined; return this.q[0]; }
  async next() {
    if ((await this.peek()) === undefined) return undefined;
    if (!this.q.length) return PAUSE;
    const tk = this.q.shift();
    if (tk && typeof tk === 'object' && tk.lisp) return this.host.evalLisp(tk.lisp);
    if (tk === '^C') throw Object.assign(new LispError('*İptal*'), { scrCancel: true });
    return tk;
  }
  isEnd(tk) { return tk === undefined || tk === '' || tk === null; }
  /** Betiğin belirteçleri bitti (artımlı oturumda sonraki (command …) beklenir) */
  async scriptEnd() { return (await this.peek()) === undefined; }
  /** "_CLose" → "CLOSE" */
  opt(tk) { return String(tk ?? '').trim().toUpperCase().replace(/^[_.]+/, '').replace(/İ/g, 'I'); }
  say(s) { this.host.print?.('\n' + s); }

  /** Ham değer: PAUSE / eksik belirteçte kullanıcıya metin sorar */
  async raw(prompt = t('Metin: ')) {
    const tk = await this.next();
    if (tk !== undefined && tk !== PAUSE) return tk;
    return (await this.host.getString(prompt, true)) ?? '';
  }
  /** Metin; Enter → def (verilmediyse '') */
  async str(prompt, { def = '' } = {}) { const tk = await this.raw(prompt); return this.isEnd(tk) ? def : String(tk); }
  /** Yazı içeriği: .scr betiğinde satırın kalanı boşluklarıyla tek yanıttır (AutoCAD: metin isteminde boşluk Enter sayılmaz) */
  async line(prompt) {
    const L = LINES.get(this.q);
    if (L && this.q.length) {
      const k = L.at.length - this.q.length, from = L.at[k];
      if (from >= 0) {
        let end = L.src.indexOf('\n', from), n = 1; if (end < 0) end = L.src.length;
        while (k + n < L.at.length && (L.at[k + n] < 0 ? ~L.at[k + n] : L.at[k + n]) < end) n++;
        this.q.splice(0, n); return L.src.slice(from, end);
      }
    }
    return this.str(prompt, { def: '' });
  }
  /** Yazılan açı → iç derece: mode 'dir' yön, 'rot' dönüş, 'size' büyüklük (AUNITS, ANGBASE, ANGDIR); LISP sayısı da yazılmış sayılır (AutoCAD) */
  angleNum(tk, mode) { const v = convertInput(typeof tk === 'string' ? tk : plainNumber(Number(tk)), unitsOf(this.doc), { kind: 'angle', angle: mode }); return v ? Number(String(v).trim().replace(',', '.')) + (mode === 'dir' ? this.ucsA / D2R : 0) : NaN; } // 'dir': UCS X ekseninden yazılır, dünya açısı döner
  /** Yazılan sayı / uzunluk (fit-inç, kesir: LUNITS) */
  lengthNum(s) { const v = String(s).trim() === '' ? NaN : Number(String(s).trim().replace(',', '.')); if (!Number.isNaN(v)) return v; const c = convertInput(String(s), unitsOf(this.doc), { kind: 'distance' }); return c == null || !String(c).trim() ? NaN : Number(c); }
  /** Sayı ya da (base varsa) baz noktaya uzaklık; Enter → def. angle: açı istemi (angleNum kipi), sonuç derece */
  async val(prompt = t('Değer: '), { base = null, def, angle = null } = {}) {
    const tk = await this.raw(prompt);
    if (this.isEnd(tk) && def !== undefined) return def;
    if (typeof tk === 'bigint' || typeof tk === 'number') return angle ? this.angleNum(tk, angle) : Number(tk);
    if (base && (Array.isArray(tk) || (typeof tk === 'string' && /[<@]/.test(tk)))) { const p = Array.isArray(tk) ? this.inW(toPoint(tk)) : this.parsePoint(tk, base); return Math.hypot(p[0] - base[0], p[1] - base[1]); }
    const v = tk === '' || tk == null ? NaN : angle ? this.angleNum(String(tk), angle) : this.lengthNum(tk);
    if (Number.isNaN(v)) throw new LispError(t('sayı bekleniyordu: "{tok}"', { tok: String(tk ?? '') }));
    return v;
  }
  number(prompt) { return this.val(prompt); }
  text(prompt) { return this.str(prompt); }
  /** İsteğe bağlı son istem (ör. MIRROR "kaynak silinsin mi"): sıradaki belirteç yanıt değilse dokunulmaz → null */
  async trailing(prompt, re) {
    const tk = await this.peek();
    if (tk === undefined) return null;
    if (tk === PAUSE) { if (this.q.length) this.q.shift(); return (await this.host.getString(prompt)) ?? ''; }
    if (tk === '' || tk === null) { this.q.shift(); return ''; }
    if (typeof tk === 'string' && re.test(tk)) { this.q.shift(); return tk; }
    return null;
  }

  /**
   * Nokta / seçenek / sayı istemi → {p} | {kw} | {n} | {end} | {scale}. kws: "CLose" büyük harfleri kısaltmadır;
   * num: sayı kabul edilir; angle: sayı açıdır (angleNum kipi), derece döner. Yakalama geçersiz kılmaları (_non, _end, _mid …) sonraki noktaya uygulanır.
   */
  async ask(prompt, { base = null, kws = [], num = false, exact = false, scale = false, angle = null } = {}) {
    let snap = null;
    for (;;) {
      let tk = await this.next();
      if (tk === undefined || tk === PAUSE) {
        tk = await this.host.getPoint(prompt, base, { kw: kws }, true);
        if (tk == null || tk === '') return { end: true };
        if (Array.isArray(tk)) return { p: this.snapped(toPoint(tk), snap, base) }; // ekrandan alınan nokta zaten dünya koordinatıdır
      }
      if (this.isEnd(tk)) return { end: true };
      if (Array.isArray(tk)) return { p: this.snapped(this.inW(toPoint(tk)), snap, base) };
      if (typeof tk === 'bigint' || typeof tk === 'number') { if (num) return scale ? { scale: String(tk) } : { n: angle ? this.angleNum(tk, angle) : Number(tk) }; throw new LispError(t('nokta bekleniyordu: {tok}', { tok: String(tk) })); }
      if (typeof tk !== 'string') { if (tk instanceof Ename || tk instanceof PickSet || tk?.name === undefined) throw new LispError(t('nokta bekleniyordu: {tok}', { tok: show(tk) })); tk = String(tk.name); }
      const u = this.opt(tk);
      for (const k of kws) { const full = k.toUpperCase(), ab = k.replace(/[^A-ZÇĞİÖŞÜ0-9]/g, ''); if (u === ab || u === full || (!exact && u.length > ab.length && full.startsWith(u))) return { kw: k }; }
      if (scale && /^\d*\.?\d+(x|xp)?$/i.test(u)) return { scale: u };
      if (num && !/[,<@]/.test(tk)) { const v = angle ? this.angleNum(tk, angle) : this.lengthNum(tk); if (!Number.isNaN(v)) return { n: v }; }
      if (isTransparentInput(tk)) { await this.transparent(tk); continue; }
      const m = /^[_.]*[A-Za-zÇĞİÖŞÜçğıöşü]/.test(tk) ? parseModeList(tk) : null;
      if (m != null) { snap = m; continue; }
      const cp = await this.chained(tk, prompt, base); if (cp) return { p: cp };
      return { p: this.snapped(this.parsePoint(tk, base), snap, base) };
    }
  }
  /** Komut isteminde "'ZOOM", "'SETVAR"… : şeffaf komut çalışır, dış komut aynı istemden sürer */
  async transparent(tk) {
    const u = this.opt(tk.replace(/^'/, '')).replace(/^-/, ''), nm = this.name;
    if (!/^(Z|ZOOM|P|PAN|SETVAR|OS|OSNAP|ORTHO|SNAP|GRID|LA|LAYER|COLOR|COL|LT|LINETYPE|REDRAW|REDRAWALL)$/.test(u) && !SYSVARS.has(u) && !LISP_VARS[u]) throw new LispError(t('** Bu komut başka bir komut sürerken kullanılamaz; önce Esc ile süren komutu bitirin **'));
    try { await this.exec(tk); } finally { this.name = nm; }
  }
  /** Bileşik nokta: _mtp / _m2p (iki nokta ortası), _from (taban + uzaklık), .x .y .xy … (koordinat süzgeci, UCS) → nokta | null */
  async chained(tk, prompt, base) {
    const o = /^[_.]*[A-Za-z0-9]+$/.test(tk) ? parseOverride(tk) : null;
    if (o?.chain === 'm2p') { const a = await this.point(base), b = await this.point(base); return this.host.lastPoint = a.map((v, k) => (v + (b[k] || 0)) / 2); }
    if (o?.chain === 'from') { const a = await this.point(base); return this.point(a); }
    if (!o?.filter) return null;
    const ed = this.ed, uv = (p) => { const q = ed.toU ? ed.toU(p) : p; return [q[0], q[1], p[2] || 0]; };
    const a = uv(await this.point(base)), b = uv(await this.point(base, prompt)), q = [0, 1, 2].map((k) => (o.filter.includes('xyz'[k]) ? a[k] : b[k]));
    return this.host.lastPoint = this.inW(q);
  }
  snapped(p, mode, base) {
    if (mode) { const s = closestSnap(this.host, p, mode, base); if (!s) throw new LispError(t('belirtilen noktada yakalanacak nesne yok')); p = s; }
    this.host.lastPoint = p; return p;
  }
  async point(base = null, prompt = t('Nokta: ')) {
    const r = await this.ask(prompt, { base });
    if (!r.p) throw Object.assign(new LispError('*İptal*'), { lispCancel: true });
    return r.p;
  }

  parsePoint(s, base) {
    const b = base || this.host.lastPoint || [0, 0, 0];
    const c = parseCoord(convertInput(s, unitsOf(this.doc)) ?? s); // "*x,y": dünya, ötekiler UCS koordinatı; UNITS: 1'6",2' · @10<45d30' · ANGBASE / ANGDIR
    const p = c && coordPoint(c, { base: b, rot: (v) => this.ed?.rotU?.(v) ?? v, toW: (u) => this.ed?.toW?.(u) ?? u });
    if (!p) throw new LispError(t('geçersiz nokta: "{s}"', { s }));
    if (p.length < 3) p.push(0);
    this.host.lastPoint = p;
    return p;
  }

  // ---------------------------------------------------------------- değişkenler (SYSVARS + AutoLISP ek tablosu)
  varCtx() { return { doc: this.doc, editor: this.ed, app: this.host.app, host: this.host, lisp: this.host.lisp }; }
  get vars() { return this.host.lisp?.sysvars || (this._vars ||= new Map()); }
  getVar(n) { if (SYSVARS.has(n)) return SYSVARS.get(n, this.varCtx()); if (this.vars.has(n)) return this.vars.get(n); const x = LISP_VARS[n]; return x?.get && this.host.lisp ? x.get(this.varCtx()) : x?.init; }
  setVar(n, v) { if (SYSVARS.has(n)) { try { SYSVARS.set(n, typeof v === 'bigint' ? Number(v) : v, { ctx: this.varCtx(), source: 'script' }); } catch { /* salt okunur */ } } else if (LISP_VARS[n]?.set && this.host.lisp) LISP_VARS[n].set(v, this.varCtx()); else this.vars.set(n, v); }
  commitBlockPlan(plan, label) { erasing(this.doc, plan.changes.filter((c) => !c.after).map((c) => c.id), () => commitBlocks(this.doc, label, [{ name: plan.name, before: plan.before, after: plan.def }], plan.changes)); } // OOPS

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
    const path = async () => { const pts = []; while (!this.isEnd(await this.peek())) pts.push(await this.point(pts.at(-1))); this.q.shift(); return pts; };
    for (;;) {
      const tk = await this.next();
      let got = false;
      if (tk === undefined) { if (!ids.size) put(await ask()); break; }
      if (tk === '' || tk === null) break;
      if (tk === PAUSE) { got = put(await ask()); if (!this.q.length && this.sess?.closed) break; } // LISP bitti: seçim kullanıcınındır
      else if (tk instanceof PickSet) got = put(tk.ids);
      else if (tk instanceof Ename) got = put([tk.id]);
      else if (Array.isArray(tk) && tk[0] instanceof Ename) got = put([tk[0].id]); // (entsel): (nesne nokta)
      else if (Array.isArray(tk)) got = put(at(this.inW(toPoint(tk))));
      else if (typeof tk === 'string') {
        const id = matchKeyword(tk.replace(/^\./, ''), SELECT_KW)?.id;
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
  /** Değiştirilecek nesneler: kilitli katmandakiler ayıklanır ve sayısı yazılır (AutoCAD gibi) */
  unlocked(ids) { const D = this.doc, out = ids.filter((id) => D.items.has(id) && !D.isLocked(D.items.get(id))), n = ids.length - out.length; if (n) this.say(tn('{n} nesne kilitli katmanda', n)); if (ids.areas) out.areas = ids.areas; return out; }
  /** Seçim boş ve yanıt bekleyen belirteç yok: komut biter. (command …) içinde kalan yanıtlar yine okunur; ayrı komut sanılmaz */
  noSel(ids) { return !ids.length && !(this.sess?.q === this.q && this.q.length); }
  async boxOf(crossing) {
    const p = await this.point(), q = await this.point(p);
    const box = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])], c = crossing(p, q);
    return [this.ed.boxSelect(box, c), c ? box : null];
  }

  props() { return this.ed.newEntityProps(); }
  add(label, ents) { return this.doc.addEntities(label, ents); }

  /** Bir komutun bütün değişiklikleri tek geri alma adımıdır (AutoCAD: U son komutu geri alır; src/cmdundo.js ile aynı kural); açık UNDO grubu ve işaretler korunur */
  async oneStep(fn) {
    const D = this.doc, st = D?.undoStack, top = st?.at(-1);
    if (st) holdSteps(D);
    try { return await fn(); } finally { if (st && this.doc === D && !isGroupOpen(D)) { EXT.sideState?.settle(D); mergeSince(D, st, top); } if (st) releaseSteps(D); }
  }
  /** Komutu düzenleyicide sürer (d2x/actrec geri dönüşü); düzenleyicisiz motorda false */
  async drive(raw) {
    for (const hk of EXT.scriptHooks || []) if (hk.fallback && await hk.fallback(raw, this)) return true;
    return false;
  }

  async exec(raw) {
    const name = raw.toUpperCase().replace(/^[_.']+/, '');
    const n = this.name = name.replace(/^-[_.]*/, '');
    const ed = this.ed;
    for (const hk of EXT.scriptHooks || []) if (hk.pre && await hk.pre(raw, this)) return; // d2x/actrec: makro oynatma
    if (/^(L|LINE|A|ARC)$/.test(n) && this.q[0] === '' && await this.drive(raw)) return; // ilk istemde Enter: son çizgiden / yaydan sürer (düzenleyici komutu)
    if (Object.hasOwn(SCRIPT_CMDS, n)) { await SCRIPT_CMDS[n](this); return; }
    switch (n) {
      case 'POINT': case 'PO': { const p = await this.point(); this.add(t('Nokta'), [{ type: 'POINT', ...this.props(), position: xyz(p) }]); return; }
      case 'ERASE': case 'E': { const ids = await this.selection(); const del = this.unlocked(ids); erasing(this.doc, del, () => this.doc.deleteIds(t('Sil'), del)); return; }
      case 'UNDO': { // sayı | BEgin | End | Mark | Back | Auto | Control (undomem.js)
        try { await runUndoTokens(this.doc, () => this.next(), [this.doc]); } catch (err) { throw new LispError(err.message); }
        return;
      }
      case 'U': this.doc.undo(); return;
      case 'REDO': this.doc.redo(); return;
      case 'REGEN': case 'REGENALL': if (EXT.actions?.regen) { EXT.actions.regen(ed, this.host.app); return; } // alanları da yeniler (src/ext/fields.js)
      // falls through
      case 'REDRAW': this.host.app?.renderer.request(); return;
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
        const top = this.sess;
        if (await this.withFeed(() => this.host.runLispCommand?.(n))) { while (this.sess && this.sess !== top) await this.endCommand(); return; }
        for (const hk of EXT.scriptHooks || []) if (hk.fallback && await hk.fallback(raw, this)) return; // d2x/actrec: düzenleyici komutları
        if (SYSVARS.has(n) || LISP_VARS[n]) { await setNamed(this, n); return; } // değişken adı komut gibi yazıldı
        throw new LispError(t('bilinmeyen komut: {raw}', { raw }));
      }
    }
  }
}

function xyz(p) { return { x: p[0], y: p[1], z: p[2] || 0 }; }
export { toNum };
