// Web görüntüleyici: LISP yorumlayıcısı, komut motoru ve DCL ilk yüklemede inmez. Derleme (src/viewer/manifest.js VIEWER_IMPORTS)
// src/main.js'in lisp.js, cmdengine.js, dcl.js ve lisp-samples.js içe aktarmalarını buraya yönlendirir; dosyalar değişmez.
//
// Görüntüleyicide LISP / betik dosyası yüklenmez (src/viewer/app.js); geriye komut satırına yazılan "(…)" ifadesi kalır.
// İlk ifade gerçek modülleri yükler ve bitince çalışır. Yüklenirken yazılan ikinci ifade aynı yüklemeyi bekler, Esc bekleyen
// ifadeleri iptal eder. Yükleme başarısızsa hata komut satırında LISP hatası olarak görünür, sonraki ifade yeniden dener.
import { registry } from '../ext-api.js';
import { LispError } from '../lispbase.js';
import { t } from '../i18n.js';

/** Değiştirilebilir yükleyici (testler) */
export const loader = { load: () => Promise.all([import('../lisp.js'), import('../cmdengine.js'), import('../dcl.js')]) };

const NO_GLOBALS = new Map();
const st = { host: null, opts: null, dcl: null, lisp: null, engine: null, parse: null, wait: null, tail: null, epoch: 0 };

/** Sonucun yazılışı: ilk ifade değerlendirilmeden çağrılmaz; yükleme bitince lisp.js'inkidir */
export let show = (x) => String(x);

async function build() {
  const [L, C, D] = await loader.load();
  const lisp = new L.Lisp(st.host), engine = new C.CommandEngine(Object.create(st.opts, { lisp: { value: lisp } }));
  for (const fn of registry.lispInstallers) { try { fn(lisp, st.host); } catch (err) { console.warn('LISP eklentisi', err); } }
  if (st.dcl) D.installDcl(lisp, st.dcl);
  show = L.show;
  Object.assign(st, { lisp, engine, parse: C.parseScript });
}
/** Gerçek yorumlayıcıyı bekler. Beklerken Esc'e basılırsa ifade sessizce iptal olur. */
async function ready() {
  if (st.lisp) return st;
  const epoch = st.epoch;
  st.opts?.app?.prompt?.(t('Yükleniyor…'));
  st.wait ??= build().finally(() => { st.wait = null; });
  await st.wait;
  if (epoch !== st.epoch) throw Object.assign(new LispError('*İptal*'), { lispCancel: true });
  return st;
}
/** Yükleme sırasında verilen ifadeler yazılış sırasıyla, biri bitince öteki başlayarak çalışır */
function queued(run) {
  if (st.lisp && !st.tail) return run(st.lisp);
  const prev = st.tail, loaded = ready();
  const p = (async () => { try { await prev; } catch { /* önceki ifadenin hatası kendi satırında yazıldı */ } return run((await loaded).lisp); })();
  loaded.catch(() => {});
  st.tail = p;
  const done = () => { if (st.tail === p) st.tail = null; };
  p.then(done, done);
  return p;
}
export const lispLoaded = () => !!st.lisp;

export class Lisp {
  constructor(host) { Object.assign(st, { host, opts: null, dcl: null, lisp: null, engine: null, parse: null, wait: null, tail: null }); }
  get host() { return st.host; }
  get globals() { return st.lisp ? st.lisp.globals : NO_GLOBALS; }
  get steps() { return st.lisp ? st.lisp.steps : 0; }
  set steps(v) { if (st.lisp) st.lisp.steps = v; }
  get running() { return st.lisp ? st.lisp.running : !!st.wait; }
  /** Yorumlayıcının işlevlerini doğrudan okuyan kod (paletlerin DIESEL ortamı) önce bunu bekler */
  async ready() { await ready(); }
  /** Yüklenmeden önce: kurucular yükleme bitince gerçek yorumlayıcıyla yeniden çağrılır */
  def(name, fn) { st.lisp?.def(name, fn); }
  commandFn(name) { return st.lisp ? st.lisp.commandFn(name) : null; }
  abort() { if (st.lisp) st.lisp.abort(); else if (st.wait) st.epoch++; }
  async evalString(src) { return queued((l) => l.evalString(src)); }
  async runCommand(name) { return queued((l) => l.runCommand(name)); }
}

export class CommandEngine {
  constructor(opts) { st.opts = opts; }
  get running() { return st.engine ? st.engine.running : false; }
  get suspended() { return st.engine ? st.engine.suspended : false; }
  abort() { st.engine?.abort(); }
  commandActive() { if (st.engine) return st.engine.commandActive(); const tl = st.opts.editor?.tool; return !!(tl && tl.name !== 'lispask'); }
  commandName() { return st.engine ? st.engine.commandName() : String(st.opts.editor?.tool?.name || '').toUpperCase(); }
  async run(...a) { return (await ready()).engine.run(...a); }
  async lispCommand(...a) { return (await ready()).engine.lispCommand(...a); }
  async endCommand() { return st.engine?.endCommand(); }
  async cancelCommand() { return st.engine?.cancelCommand(); }
  async runScript(script, name) { const r = await ready(); return r.engine.runScript(script?.lateText == null ? script : r.parse(script.lateText), name); }
  async resumeScript() { return (await ready()).engine.resumeScript(); }
  async restartScript() { return (await ready()).engine.restartScript(); }
  /** Betik çalışmıyorken girdi doğrudan kullanıcıdan alınır; motor yüklenince onun besleyicisi araya girer */
  feeds(h) {
    let eng = null, real = null;
    const via = (k) => (...a) => { if (!st.engine) return h[k](...a); if (eng !== st.engine) { eng = st.engine; real = eng.feeds(h); } return real[k](...a); };
    return { getPoint: via('getPoint'), getString: via('getString'), getSelection: via('getSelection') };
  }
}
/** Betik metni motor yüklenince çözümlenir */
export const parseScript = (text) => (st.parse ? st.parse(text) : { lateText: String(text ?? '') });
export function installDcl(_lisp, host) { st.dcl = host; }

/** Örnek LISP yalnız düzenleyicinin LISP sekmesindedir; sekme görüntüleyicide açılmaz */
export const SAMPLE_LISP_NAME = 'voltcad-elektrik.lsp';
export const SAMPLE_LISP = '';
