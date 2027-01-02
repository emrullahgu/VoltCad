// Ağ çözücü ve ağ dışa aktarımı arayüzü (Dalga 2e-3). Saf mantık: src/net/cplx.js, sparse.js, lfybus.js, solver.js,
// solverops.js, solver.worker.js, synth.js; dışa aktarıcılar src/export/net/*. Belge: docs/features/netsolver.md
//   AGEXPORT, AGDISAKTAR, AGDIŞAKTAR, NETEXPORT   ağ modelini (seçilen işletme modu, yük akışı ayarlarıyla aynı ağ) OpenDSS
//                                                  .dss / pandapower .py / MATPOWER .m / vcnet .json olarak dışa aktarır
//   AGCOZUCU, AGÇÖZÜCÜ, NETSOLVER                 yük akışı yöntemi (süpürme / Y-bus seyrek LU), Z-bus arka ucu ve ölçüm
//   Sistem değişkeni NETZBUS (kullanıcı): 0 yerleşik LDLᵀ · 1 seyrek LU · 2 otomatik (LDLᵀ; çözülemezse LU) — varsayılan 2
//   LISP: (vc:netexport "dss") → dışa aktarım metni
// Kalıcılık: dışa aktarım tercihleri proje eklenti verisinde (project.ext.netsolver → .vcad); yük akışı yöntemi YUKAKISI
// ayarlarında (project.ext.loadflow.solver). Çizime / DXF'e nesne yazılmaz.
import {
  registerCommand, registerAction, registerMenuItem, registerExportItem, registerSysvar, getSysvar, setSysvar, registerInit,
  registerLispInstaller, extData, getHost,
} from '../ext-api.js';
import { computeLoadFlow, lfState } from './loadflow.js';
import { NET_FORMATS, exportNet, vcnetFromModel, formatKey, vcnetSummary } from '../export/net/index.js';
import { modesOf } from '../net/opmodes.js';
import { setZbusBackend, zSolveLDL } from '../net/sczbus.js';
import { zSolveLU } from '../net/sparse.js';
import { sharedSolver } from '../net/solver.js';
import { t, tn, numLocale, localeNum } from '../i18n.js';
import '../net/lfybus.js'; // LF_SOLVERS.ybus kaydı

const KEY = 'netsolver';
const nf = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : localeNum(+v, numLocale(), d));

// ---------------- Z-bus arka ucu ----------------
export const ZBUS_MODES = { 0: t('Yerleşik LDLᵀ (pivotsuz)'), 1: t('Seyrek LU (kısmi pivotlu)'), 2: t('Otomatik (LDLᵀ; çözülemezse LU)') };
export function applyZbus(v) {
  const m = +v;
  if (m === 1) setZbusBackend((Y) => zSolveLU(Y));
  else if (m === 2) setZbusBackend((Y) => zSolveLDL(Y) ?? zSolveLU(Y));
  else setZbusBackend(null);
}
registerSysvar('NETZBUS', {
  type: 'int', init: 2, values: [0, 1, 2], scope: 'registry',
  desc: t('Kısa devre Z-bus çözücüsü: 0 yerleşik LDLᵀ, 1 seyrek LU, 2 otomatik (LDLᵀ; çözülemezse LU)'), onChange: (v) => applyZbus(v),
});
applyZbus(getSysvar('NETZBUS', 2));
registerInit(() => applyZbus(getSysvar('NETZBUS', 2)));

// ---------------- tercihler ----------------
const DEF = { format: 'dss', results: true, mode: null };
function prefs() {
  const H = getHost();
  if (!H?.project?.()) return { ...DEF };
  const raw = extData(KEY, {});
  if (!formatKey(raw.format) && raw.format !== 'all') raw.format = DEF.format;
  if (typeof raw.results !== 'boolean') raw.results = DEF.results;
  return raw;
}
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

/** Geçerli proje + çizim + doc.net → vcnet (seçilen işletme modu; YUKAKISI ayarları) */
export function currentVcnet({ mode = null, results = true } = {}) {
  const H = getHost();
  const r = computeLoadFlow(mode ? { mode } : {});
  if (!r?.L) return null;
  const name = String(H?.app?.fileName || 'voltcad').replace(/\.[^.]+$/, '');
  return { V: vcnetFromModel({ M: r.M, L: r.L, name, results }), M: r.M, L: r.L, name };
}

async function saveOne(base, fmt, V) {
  const H = getHost();
  const e = exportNet(fmt, V);
  return await H.saveBlob(`${base}.${e.ext}`, e.text, e.mime, [{ name: e.label, extensions: [e.ext] }]) !== null;
}

// ---------------- AGEXPORT ----------------
export async function exportDialog() {
  const H = getHost();
  if (!H?.openDlg) return;
  const { h } = H;
  const P = prefs();
  const base = computeLoadFlow();
  if (!base?.M) { H.toast(t('Ağ modeli kurulamadı (pano projesi boş mu?)'), true); return; }
  const modes = modesOf(base.M, { all: true });
  const res = await H.openDlg((f, resolve, close) => {
    const fmt = h('select', {}, ...Object.entries(NET_FORMATS).map(([k, F]) => h('option', { value: k }, F.label)), h('option', { value: 'all' }, t('Tümü (dört dosya)')));
    fmt.value = P.format;
    const md = h('select', {}, ...modes.map((m) => h('option', { value: m.id }, m.name || m.id)));
    md.value = modes.some((m) => m.id === P.mode) ? P.mode : (base.L?.mode?.id ?? modes[0]?.id ?? '');
    const rs = h('input', { type: 'checkbox' });
    rs.checked = P.results !== false;
    const info = h('p', { class: 'muted' });
    const upd = () => {
      try {
        const c = currentVcnet({ mode: md.value || null, results: false });
        const s = c && vcnetSummary(c.V);
        info.textContent = s ? t('{buses} ({energized} enerjili), {lines}{zero}, {loads} — {P} kW / {Q} kvar, {sources}', { buses: tn('{n} bara', s.buses), energized: s.energized, lines: tn('{n} kapalı dal', s.lines), zero: s.zero ? t(' ({zero} sıfır empedanslı)', { zero: s.zero }) : '', loads: tn('{n} yük', s.loads), P: nf(s.P), Q: nf(s.Q), sources: tn('{n} kaynak', s.sources) }) : t('Ağ kurulamadı');
      } catch (err) { info.textContent = t('Ağ kurulamadı: {message}', { message: err.message }); }
    };
    md.onchange = upd;
    upd();
    f.append(
      h('h2', {}, t('Ağ dışa aktarımı (AGEXPORT)')),
      h('p', { class: 'muted' }, t('Yük akışının çözdüğü ağın aynısı (seçilen işletme modu, YUKAKISI kablo sıcaklığı ve yük modelleri) dış araçlarla doğrulama için yazılır. Pano eşzamanlılık katsayıları (ks) yazılmaz: yükler anma değerleriyle gider ve gömülü sonuçlar aynı ağın ks\'siz çözümüdür. OpenDSS 4 iletkenli dengesiz, MATPOWER pozitif bileşen (dengeli) eşdeğeridir.')),
      h('div', { class: 'row' }, h('label', {}, t('Biçim'), fmt), h('label', {}, t('İşletme modu'), md)),
      h('label', {}, rs, t(' VoltCAD sonuçlarını göm (doğrulama koşumu karşılaştırır)')),
      info,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve({ format: fmt.value, mode: md.value || null, results: rs.checked }); close(); } }, t('Dışa aktar'))));
  });
  if (!res) return;
  if (getHost()?.project?.()) { const raw = extData(KEY, {}); Object.assign(raw, res); persist(); }
  const c = currentVcnet({ mode: res.mode, results: res.results });
  if (!c) { H.toast(t('Ağ kurulamadı'), true); return; }
  const fmts = [];
  for (const k of res.format === 'all' ? Object.keys(NET_FORMATS) : [res.format]) if (await saveOne(c.V.name, k, c.V)) fmts.push(k);
  if (!fmts.length) return; // kayıt penceresinde vazgeçildi
  if (c.L && !c.L.converged && res.results) H.toast(t('Uyarı: yük akışı yakınsamadı — gömülü sonuçlar güvenilir değil'), true);
  else H.toast(t('Ağ dışa aktarıldı: {files}', { files: fmts.map((k) => NET_FORMATS[k].ext).join(', ') }));
}

// ---------------- AGCOZUCU ----------------
export async function solverDialog() {
  const H = getHost();
  if (!H?.openDlg) return;
  const { h } = H;
  await H.openDlg((f, resolve, close) => {
    const st = lfState();
    const lf = h('select', {}, h('option', { value: 'sweep' }, t('Geri / ileri süpürme (varsayılan)')), h('option', { value: 'ybus' }, t('Y-bus + seyrek LU')));
    lf.value = st.solver === 'ybus' ? 'ybus' : 'sweep';
    lf.onchange = () => {
      const s = lfState();
      if (lf.value === 'ybus') s.solver = 'ybus'; else delete s.solver;
      persist();
    };
    const zb = h('select', {}, ...Object.entries(ZBUS_MODES).map(([k, lbl]) => h('option', { value: k }, lbl)));
    zb.value = String(getSysvar('NETZBUS', 2));
    zb.onchange = () => { try { setSysvar('NETZBUS', +zb.value); } catch (err) { H.toast(err.message, true); } };
    const out = h('div', { class: 'note', style: 'max-height:40vh;overflow:auto;white-space:pre;font-family:monospace;font-size:11px' });
    const run = h('button', { class: 'btn small', type: 'button' }, t('Ölç (100 / 1 000 / 10 000 bara)'));
    run.onclick = async () => {
      run.disabled = true;
      out.textContent = t('Ölçülüyor ({where})…', { where: sharedSolver().mode === 'worker' ? t('arka plan işlemi') : t('ana işlem') });
      try {
        const rows = await sharedSolver().run('bench', { sizes: [100, 1000, 10000], lfMax: 2000 });
        const head = t('bara    göz   dolgu  ayrıştırma ms  çözüm ms  süpürme ms  Y-bus ms  iter');
        out.textContent = [head, ...rows.map((r) => `${String(r.n).padEnd(7)} ${String(r.meshes).padEnd(5)} ${String(r.fill).padEnd(6)} ${String(r.factorMs).padEnd(14)} ${String(r.solveMs).padEnd(9)} ${String(r.sweepMs ?? '—').padEnd(11)} ${String(r.ybusMs ?? '—').padEnd(9)} ${r.lfIt ?? '—'}`),
          '', t('Sentetik (KURGUSAL) radyal ve gözlü ağlar; süreler bu makineye özgüdür.')].join('\n');
      } catch (err) { out.textContent = t('Ölçüm hatası: {message}', { message: err.message }); }
      run.disabled = false;
    };
    f.append(
      h('h2', {}, t('Ağ çözücüsü (AGCOZUCU)')),
      h('label', {}, t('Yük akışı yöntemi (YUKAKISI)'), lf),
      h('label', {}, t('Kısa devre Z-bus (NETZBUS)'), zb),
      h('p', { class: 'muted' }, t('İki yük akışı yöntemi aynı denklemleri çözer (sonuçlar yakınsama toleransı içinde aynıdır). Y-bus çok gözlü / büyük ağlarda ölçeklenir; süpürme küçük radyal ağlarda hızlıdır.')),
      run, out,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
}

registerCommand(['AGEXPORT', 'AGDISAKTAR', 'AGDIŞAKTAR', 'NETEXPORT'], 'netexport');
registerCommand(['AGCOZUCU', 'AGÇÖZÜCÜ', 'NETSOLVER'], 'netsolver');
registerAction('netexport', () => { exportDialog().catch((err) => getHost()?.toast?.(t('Ağ dışa aktarımı: {message}', { message: err.message }), true)); });
registerAction('netsolver', () => { solverDialog().catch((err) => getHost()?.toast?.(t('Ağ çözücüsü: {message}', { message: err.message }), true)); });
registerMenuItem({ label: t('Ağ çözücüsü (yük akışı yöntemi, Z-bus, ölçüm) — AGCOZUCU'), kbd: 'AGCOZUCU', run: () => getHost().editor.run('netsolver') });
registerExportItem({ label: t('Ağ modeli — OpenDSS / pandapower / MATPOWER…'), kbd: 'AGEXPORT', run: () => getHost().editor.run('netexport') });

// LISP: (vc:netexport "dss" ["Mod"]) → metin
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  lisp.def('VC:NETEXPORT', ([fmt, mode]) => {
    const k = formatKey(fmt ?? 'dss');
    if (!k) return null;
    const c = currentVcnet({ mode: mode ? String(mode) : null });
    return c ? exportNet(k, c.V).text : null;
  });
});
