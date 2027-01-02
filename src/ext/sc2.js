// Kısa devre (IEC 60909-0:2016) — çok kaynaklı, işletme modlu hesap arayüzü: KISADEVRE komutu, "Kısa devre" sekmesi, CSV,
// rapor bölümü ve diğer birimler için sonuç kaynağı (getShortCircuit). Hesap: src/net/shortcircuit.js · Belge: docs/features/sc2.md
// Kalıcılık: doc.sc2 (model belgesi) → .vcad docExt.sc2 (registerNativeHook). Ayar değişiklikleri tek geri alma adımıdır.
// Ağ (kaynaklar, kuplajlar, işletme modları) AGMODELI / ISLETMEMODU ile girilir (src/ext/netmodel.js).
import {
  registerCommand, registerAction, registerMenuItem, registerNativeHook, registerTab, registerInit, registerExportItem,
  registerReportSection, registerLispInstaller, registerShortCircuitSource, getHost, drawingName, onActiveDoc,
} from '../ext-api.js';
import { currentModel } from './netmodel.js';
import { analyze } from '../net/opmodes.js';
import { scAnalyze, scCsv, scUpper, scUpperNote, thetaText, normalizeSc, serializeSc, SC_DEFAULTS, TMIN_VALUES, VECTOR_GROUPS, SC_CLAUSE } from '../net/shortcircuit.js';
import { VG_Z0 } from '../sc60909.js';
import { SOURCE_KINDS } from '../net/model.js';
import { sectionErrors } from '../rules/calcfind.js';
import { t, tn, tOut, numLocale, localeNum, getOutLang, tc } from '../i18n.js';
import { lineLabel } from '../cabletext.js';
import { toOut } from '../i18nout.js';

const KEY = 'sc2';
registerNativeHook({
  key: KEY,
  save: (doc) => serializeSc(doc.sc2),
  load: (doc, data) => { doc.sc2 = data ? normalizeSc(data) : null; },
});

registerCommand(['KISADEVRE', 'KISADEVREHESABI', 'KD60909', 'SHORTCIRCUIT', 'SCCALC', 'SCANALYSIS'], 'sc2dialog');
registerCommand(['KISADEVRECSV', 'SCCSV', 'SCLIST'], 'sc2csv');
registerAction('sc2dialog', () => guard(() => scDialog('buses')));
registerAction('sc2csv', () => guard(() => exportCsv()));
registerMenuItem({ label: t('Kısa devre: Ik3 / Ik2 / Ik1 max-min, işletme modları — KISADEVRE'), kbd: 'KISADEVRE', run: () => getHost().editor.run('sc2dialog') });
registerExportItem({ label: t('Kısa devre listesi (CSV)…'), kbd: 'KISADEVRECSV', run: () => guard(() => exportCsv()) });
registerTab({ key: KEY, label: t('Kısa devre'), render: (el) => renderTab(el) });

function guard(fn) {
  const H = getHost();
  Promise.resolve().then(fn).catch((err) => { console.error(err); H?.toast?.(t('Kısa devre: {message}', { message: err.message }), true); });
}

// ---------------- ayarlar ve hesap ----------------
const mdoc = () => getHost()?.modelDoc || getHost()?.doc;
/** Belgenin kısa devre ayarları (normalize edilmiş kopya) */
export function scSettings(doc = mdoc()) { return normalizeSc(doc?.sc2); }
/** Ayarları tek geri alma adımıyla yazar (commitNet ile aynı düzen: veri model belgesinde, adım etkin belgede) */
export function commitSc(next, label = t('Kısa devre ayarları')) {
  const d = mdoc();
  const active = getHost().doc || d;
  const clone = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
  const before = clone(d.sc2 ?? null);
  const after = normalizeSc(next);
  const apply = (v) => { d.sc2 = clone(v); refresh(); };
  apply(after);
  active.commit(label, [], { undo: () => { apply(before); d.dirty = true; }, redo: () => { apply(after); d.dirty = true; } });
  d.dirty = true;
  return after;
}
/** Geçerli çizim + pano projesi + ağ modeli + ayarlarla tüm etkin modlarda hesap */
export function computeSc(settings = null, project = undefined) {
  const M = currentModel(null, project);
  const A = analyze(M);
  const R = scAnalyze(M, { modes: A.modes, topo: A.topo, settings: settings ?? scSettings() });
  return { M, A, R };
}
registerShortCircuitSource(() => { const H = getHost(); if (!H?.project) return null; return computeSc().R; });

// LISP: (vc:sc-ik3max "ADP") → kA · (vc:sc-ik1min "ADP") → kA · devre adı ("ADP/3") da kabul edilir
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  const find = (name, q) => {
    const R = computeSc().R, s = String(name ?? '');
    const r = R.buses.find((b) => b.name === s || b.id === s) || R.circuits.find((c) => c.name === s || c.id === s);
    const v = r?.[q];
    return v == null ? null : v / 1000;
  };
  lisp.def('VC:SC-IK3MAX', ([a]) => find(a, 'Ik3max'));
  lisp.def('VC:SC-IK1MIN', ([a]) => find(a, 'Ik1min'));
  lisp.def('VC:SC-IK1MAX', ([a]) => find(a, 'Ik1max'));
  lisp.def('VC:SC-IP', ([a]) => find(a, 'ipmax'));
});

const fileBase = () => String(drawingName() || 'cizim').replace(/\.[^.]+$/, '') || 'cizim';
async function exportCsv() {
  const H = getHost();
  const { M, R } = computeSc();
  if (!R.buses.length) { H.toast(t('Pano projesinde pano yok — önce pano cetveli oluşturun'), true); return; }
  await H.saveBlob(`${fileBase()}_kisa_devre.csv`, scCsv(M, R), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}

// ---------------- biçimleme ----------------
const nf = (v, d = 2) => (v == null || v === '' || !isFinite(+v) ? '—' : localeNum(+v, numLocale(), d));
const kA = (v, d = 2) => (v == null ? '—' : nf(v / 1000, d));
const noSrc = (inf, v, d = 2) => (inf && v == null ? t('kaynak verisi yok') : kA(v, d)); // S"kQ yok: en büyük akım hesaplanamaz
// kaynak empedansı ya da kablo boyu / kesiti olmadan bulunan akımlar yalnız üst, çevrim empedansı yalnız alt sınırdır (Bulgular sekmesiyle aynı yargı)
const lim = (b, s, sign = '≤') => (scUpper(b) && s !== '—' ? `${sign} ${s}` : s);
const limNote = (h, b, v = b?.Ik3max) => (scUpper(b) && v != null ? h('div', { style: 'font-size:10.5px;color:var(--unchecked)' }, scUpperNote(b, t)) : '');
const unkCount = (R) => (R.counts.unchecked ? ` · ${tn('{n} kontrol edilemedi', R.counts.unchecked)}` : '');
const SEV = { error: [t('Hata'), 'var(--danger)'], warn: [t('Uyarı'), 'var(--warn)'], unchecked: [t('Kontrol edilemedi'), 'var(--unchecked)'], info: [t('Bilgi'), 'var(--muted)'] };

// ---------------- sekme ----------------
let panelEl = null, timer = 0;
const visible = () => panelEl && panelEl.isConnected && !panelEl.classList.contains('hidden');
function schedule(delay = 400) {
  clearTimeout(timer);
  timer = setTimeout(() => { if (visible()) { try { renderTab(panelEl); } catch (err) { console.warn('Kısa devre sekmesi', err); } } }, delay);
}
function refresh() { if (visible()) schedule(0); }
registerInit((H) => {
  if (typeof window === 'undefined' || !H?.modelDoc?.on) return;
  onActiveDoc((k) => { if (k === 'change' || k === 'load') schedule(k === 'load' ? 50 : 600); }, H);
});

function renderTab(el) {
  panelEl = el;
  const H = getHost();
  if (!H) return;
  const { h } = H;
  let res;
  try { res = computeSc(); } catch (err) { el.replaceChildren(h('p', { class: 'bad' }, t('Kısa devre hesaplanamadı: {message}', { message: err.message }))); return; }
  const { R } = res;
  const mn = (id) => R.modes.find((m) => m.id === id)?.name || '';
  const rows = R.buses.map((b) => h('tr', {},
    h('td', {}, b.name),
    h('td', { style: 'text-align:right', title: b.Ik3maxMode ? t('belirleyici mod: {mode}', { mode: mn(b.Ik3maxMode) }) : '' }, lim(b, noSrc(b.infinite, b.Ik3max)), limNote(h, b)),
    h('td', { style: 'text-align:right' }, lim(b, kA(b.ipmax))),
    h('td', { style: 'text-align:right', title: b.Ik1minMode ? t('belirleyici mod: {mode}', { mode: mn(b.Ik1minMode) }) : (b.atMin?.ik1Reason || '') }, lim(b, kA(b.Ik1min, 3))),
    h('td', { style: 'text-align:right' }, lim(b, kA(b.Ik3min)))));
  el.replaceChildren(
    h('div', { class: 'section-title' }, t('Kısa devre — IEC 60909-0')),
    h('p', { class: 'muted', style: 'font-size:11px;margin:2px 0 6px' }, t('{n} işletme modu (zarf) · {error} hata, {warn} uyarı · akımlar kA', { n: R.modes.length, error: R.counts.error, warn: R.counts.warn }), unkCount(R)),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin:0 0 6px' },
      h('button', { class: 'btn small primary', type: 'button', onclick: () => guard(() => scDialog('buses')) }, t('Ayrıntı / ayarlar…')),
      h('button', { class: 'btn small', type: 'button', onclick: () => guard(() => exportCsv()) }, 'CSV'),
      h('button', { class: 'btn small', type: 'button', onclick: () => renderTab(el) }, t('Yenile'))),
    R.buses.length
      ? h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, t('Bara')), h('th', {}, 'I"k3 max'), h('th', {}, 'ip'), h('th', {}, 'I"k1 min'), h('th', {}, 'I"k3 min'))), h('tbody', {}, ...rows))
      : h('p', { class: 'muted' }, t('Pano projesi boş. Pano cetveli ve ağ modeli (AGMODELI) girildiğinde sonuçlar burada görünür.')),
    ...R.issues.filter((i) => i.severity !== 'info').slice(0, 8).map((i) => h('p', { style: `font-size:11px;color:${SEV[i.severity][1]};margin:2px 0` }, i.text)));
}

// ---------------- diyalog ----------------
function sized(H, width, build) {
  const dlg = H.$?.('#dlg');
  const prev = dlg?.style?.width;
  if (dlg?.style) dlg.style.width = width;
  return H.openDlg(build).finally(() => { if (dlg?.style) dlg.style.width = prev; });
}

/** Tek diyalog: 'buses' (baralar), 'circuits' (devreler), 'modes' (mod bazında), 'settings' (ayarlar), 'issues' (bulgular) */
export async function scDialog(view = 'buses') {
  const H = getHost(), { h } = H;
  let draft = scSettings();
  let dirty = false;
  let modeSel = null;
  return sized(H, 'min(1150px, 98vw)', (f, resolve, close) => {
    const body = h('div', {});
    const end = () => { resolve(null); close(); };
    const edit = (fn) => { fn(draft); draft = normalizeSc(draft); dirty = true; render(); };
    const td = (...k) => h('td', {}, ...k);
    const tdr = (v, title = '') => h('td', { style: 'text-align:right', title }, v);
    const th = (...k) => h('th', {}, ...k);
    const sel = (value, opts, onchange) => h('select', { onchange: (e) => onchange(e.target.value) }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, l)));
    const numIn = (value, onchange, w = '70px') => h('input', { type: 'number', step: 'any', value: value == null ? '' : String(value), style: `width:${w}`, onchange: (e) => onchange(e.target.value === '' ? null : +e.target.value) });
    const tabBtn = (k, l) => h('button', { class: 'btn small' + (view === k ? ' primary' : ''), type: 'button', onclick: () => { view = k; render(); } }, l);

    function render() {
      const { M, R } = computeSc(draft);
      const mn = (id) => R.modes.find((m) => m.id === id)?.name || '';
      body.replaceChildren(
        h('h2', {}, t('Kısa devre hesabı — IEC 60909-0:2016')),
        h('p', { class: 'muted', style: 'font-size:12px' }, t('{n} bara, {n2} devre, {n3} kaynak, {n4} işletme modu ({v}) · {error} hata, {warn} uyarı{v1}', { n: R.buses.length, n2: R.circuits.length, n3: R.sources.length, n4: R.modes.length, v: R.modes.map((m) => m.name).join(', '), error: R.counts.error, warn: R.counts.warn, v1: dirty ? t(' · kaydedilmemiş ayar değişikliği var') : '' }), unkCount(R)),
        h('div', { class: 'actions', style: 'justify-content:flex-start;gap:6px;margin:0 0 8px;flex-wrap:wrap' },
          tabBtn('buses', t('Baralar (zarf)')), tabBtn('circuits', t('Devreler')), tabBtn('modes', t('Mod bazında')), tabBtn('settings', t('Ayarlar ve kaynaklar')), tabBtn('issues', t('Bulgular ({n})', { n: R.issues.length }))),
        view === 'buses' ? busesView(R, mn) : view === 'circuits' ? circuitsView(R, mn) : view === 'modes' ? modesView(M, R) : view === 'settings' ? settingsView(R) : issuesView(R, mn),
        h('div', { class: 'actions', style: 'flex-wrap:wrap' },
          h('button', { class: 'btn', type: 'button', onclick: () => H.saveBlob(`${fileBase()}_kisa_devre.csv`, scCsv(M, R), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]) }, 'CSV'),
          h('button', { class: 'btn', type: 'button', title: t('Ağ modeli: kaynaklar, kuplajlar, işletme modları'), onclick: () => { end(); getHost().editor.run('netopmodes'); } }, t('İşletme modları…')),
          h('span', { style: 'flex:1' }),
          h('button', { class: 'btn', type: 'button', onclick: end }, dirty ? t('Vazgeç') : t('Kapat')),
          h('button', { class: 'btn primary', type: 'button', disabled: !dirty, onclick: () => { commitSc(draft); dirty = false; H.toast(t('Kısa devre ayarları kaydedildi (.vcad ile saklanır)')); render(); } }, t('Kaydet'))));
    }

    function busesView(R, mn) {
      const rows = R.buses.map((b) => {
        if (!b.energizedIn.length) return h('tr', {}, td(b.name), h('td', { colspan: 12, class: 'muted' }, t('hiçbir modda enerjili değil')));
        const a = b.atMax;
        return h('tr', {}, td(b.name), td(a?.sys || '—'),
          h('td', { style: 'text-align:right', title: mn(b.Ik3maxMode) }, lim(b, noSrc(b.infinite, b.Ik3max)), limNote(h, b)), tdr(lim(b, kA(b.ipmax))), tdr(nf(a?.kappa, 3), a?.method || ''), tdr(lim(b, kA(b.Ibmax))), tdr(lim(b, kA(b.Ithmax))),
          tdr(lim(b, kA(b.Ik2max))), tdr(lim(b, kA(b.Ik1max))), tdr(lim(b, kA(b.Ik3min)), mn(b.Ik3minMode)), tdr(lim(b, kA(b.Ik2min))), tdr(lim(b, kA(b.Ik1min, 3)), b.Ik1min == null ? b.atMin?.ik1Reason || '' : mn(b.Ik1minMode)),
          td(h('span', { style: 'font-size:11px' }, `${mn(b.Ik3maxMode)} / ${mn(b.Ik1minMode ?? b.Ik3minMode)}`)));
      });
      return h('div', {},
        h('div', { style: 'max-height:56vh;overflow:auto' }, h('table', { class: 'count-table' },
          h('thead', {}, h('tr', {}, th(t('Bara')), th(tc('topraklama', 'Sistem')), th('I"k3 max'), th('ip'), th('κ'), th('Ib'), th('Ith'), th('I"k2 max'), th('I"k1 max'), th('I"k3 min'), th('I"k2 min'), th('I"k1 min'), th(t('Belirleyici mod (max / min)')))),
          h('tbody', {}, ...rows))),
        h('p', { class: 'note' }, t('Akımlar kA. En büyük: cmax, 20 °C, S"kQmax, KT/KG, motor ve evirici katkısı; en küçük: cmin, {thetaE} °C, S"kQmin, KT yok (mevcut hesapla tutarlılık; tipik trafoda KT > 1 olduğundan en küçük akım ~%1 büyük çıkar). Zarf: etkin işletme modlarının en kötüsü (sonsuz şebekeli modda en büyük akım —); hücrenin ipucu belirleyici modu gösterir. ip: tek beslemeli ağda R/X\'ten, gözlü / çok kaynaklıda yöntem {method} ({ip}). Ith: Tk = {Tk} s, n = 1 ({ith}).', { thetaE: thetaText(draft, (v) => nf(v, 0)), method: draft.method, ip: SC_CLAUSE.ip, Tk: nf(draft.Tk, 2), ith: SC_CLAUSE.ith })));
    }

    function circuitsView(R, mn) {
      const rows = R.circuits.map((c) => h('tr', {}, td(c.name), td(c.desc || ''), td(c.phases === 3 ? '3F' : '1F'), td(lineLabel(c.cable)), tdr(nf(c.cable?.L, 1)), tdr(c.cable?.busway ? '' : nf(c.cable?.S, 1)),
        h('td', { style: 'text-align:right' }, lim(c.atBreaker, noSrc(c.atBreaker?.infinite, c.atBreaker?.Ik3max)), limNote(h, c.atBreaker)), tdr(lim(c.atBreaker, kA(c.atBreaker?.ipmax))), tdr(lim(c.atBreaker, kA(c.atBreaker?.Ik1max))),
        tdr(lim(c, kA(c.Ik3min, 3))), tdr(lim(c, kA(c.Ik2min, 3))), h('td', { style: 'text-align:right', title: c.Ik1min == null ? c.atMin?.ik1Reason || '' : mn(c.Ik1minMode) }, lim(c, kA(c.Ik1min, 3)), c.missing.length > (c.atBreaker?.missing.length || 0) ? limNote(h, c, c.Ik1min ?? c.Ik3min) : ''),
        tdr(lim(c, c.atMin?.Zloop == null ? '—' : nf(c.atMin.Zloop * 1000, 1), '≥'))));
      return h('div', {},
        h('div', { style: 'max-height:56vh;overflow:auto' }, h('table', { class: 'count-table' },
          h('thead', {}, h('tr', {}, th(t('Devre')), th(t('Açıklama')), th(t('Faz')), th(t('Kablo')), th('L m'), th('S mm²'), th(t('Şalterde I"k3 max')), th(t('Şalterde ip')), th(t('Şalterde I"k1 max')), th(t('Uçta I"k3 min')), th(t('Uçta I"k2 min')), th(t('Uçta I"k1 min')), th('Zloop mΩ'))),
          h('tbody', {}, ...rows))),
        h('p', { class: 'note' }, t('Cihaz yeri: şalter (devre başı) = bara değeri — kesme kapasitesi (Icn / Icu) için en büyük; kablo sonu — otomatik kesme ve kablo koruması için en küçük. Tek fazlı devrelerde uçta yalnız faz-toprak akımı verilir.')));
    }

    function modesView(M, R) {
      if (!modeSel || !R.perMode.has(modeSel)) modeSel = R.modes[0]?.id;
      const r = R.perMode.get(modeSel);
      const name = (id) => (id === 'motors' ? 'motorlar' : M.nodes.get(id)?.name || id);
      const rows = r ? R.buses.filter((b) => r.max.buses.has(b.id)).map((b) => {
        const a = r.max.buses.get(b.id), n = r.min.buses.get(b.id);
        return h('tr', {}, td(b.name), h('td', { style: 'text-align:right' }, lim(a, kA(a?.Ik3)), limNote(h, a, a?.Ik3)), tdr(lim(a, kA(a?.ip))), tdr(nf(a?.kappa, 3)), tdr(lim(a, kA(a?.Ik1))), tdr(lim(a, kA(n?.Ik3))), tdr(lim(a, kA(n?.Ik1, 3))),
          tdr(a?.Z1 ? `${nf(a.Z1.R * 1000, 2)} + j${nf(a.Z1.X * 1000, 2)}` : '—'),
          td(h('span', { style: 'font-size:11px' }, (a?.contrib || []).map((x) => `${name(x.id)} ${kA(x.I)}`).join(', '))));
      }) : [];
      return h('div', {},
        h('div', { class: 'row', style: 'gap:6px;margin-bottom:6px' }, t('Mod:'), ' ', sel(modeSel, R.modes.map((m) => [m.id, m.name]), (v) => { modeSel = v; render(); })),
        h('div', { style: 'max-height:52vh;overflow:auto' }, h('table', { class: 'count-table' },
          h('thead', {}, h('tr', {}, th(t('Bara')), th('I"k3 max'), th('ip'), th('κ'), th('I"k1 max'), th('I"k3 min'), th('I"k1 min'), th('Z1 mΩ (max)'), th(t('Kaynak katkıları kA')))),
          h('tbody', {}, ...rows))),
        h('p', { class: 'note' }, t('Kaynak katkıları Z-bus transfer empedanslarından (Ij = Zki·I"k / Zkaynak); evirici katkısı akım sınırıyla. Modda enerjisiz baralar listelenmez.')));
    }

    function settingsView(R) {
      const D = draft;
      const set = (k) => (v) => edit((x) => { x[k] = v; });
      const field = (label, input, note = '') => h('tr', {}, td(label), td(input), h('td', { class: 'muted', style: 'font-size:11px;white-space:normal' }, note));
      const srcRows = R.sources.map((s) => {
        const o = D.sources[s.id] || {};
        const setS = (k, v) => edit((x) => { x.sources[s.id] = { ...(x.sources[s.id] || {}) }; if (v == null || v === '') delete x.sources[s.id][k]; else x.sources[s.id][k] = v; });
        const isT = s.kind === 'mvtrafo' || s.kind === 'trafo', isG = s.kind === 'gen', isC = ['ups', 'pv', 'storage'].includes(s.kind);
        const mx = s.max;
        return h('tr', {}, td(s.name), td(SOURCE_KINDS[s.kind] || s.kind), td(s.earthing || '—'),
          td(isT ? sel(o.vg || 'Dyn', VECTOR_GROUPS.map((v) => [v, `${v}${VG_Z0[v] == null ? t(' (nötrsüz)') : ` (Z0/Z1 ≈ ${nf(VG_Z0[v], 2)})`}`]), (v) => setS('vg', v)) : '—'),
          td(isT || s.kind === 'grid' ? numIn(o.z0 ?? null, (v) => setS('z0', v), '60px') : '—'),
          td(isG ? numIn(o.x0 ?? null, (v) => setS('x0', v), '60px') : '—'),
          td(isC ? numIn(o.Ilimit1 ?? null, (v) => setS('Ilimit1', v), '60px') : '—'),
          td(h('span', { style: 'font-size:11px' }, mx?.type === 'v' ? `Z1 = ${nf(mx.Z1.R * 1000, 3)} + j${nf(mx.Z1.X * 1000, 3)} mΩ${mx.Z0 ? `, Z0 = ${nf(mx.Z0.R * 1000, 3)} + j${nf(mx.Z0.X * 1000, 3)} mΩ` : t(', Z0 yok')}; ${mx.note}` : mx?.type === 'i' ? `Ilim = ${nf(mx.Ilim, 1)} A; ${mx.note}` : (mx?.error || ''))));
      });
      return h('div', { style: 'max-height:60vh;overflow:auto' },
        h('div', { class: 'section-title' }, t('Hesap ayarları')),
        h('table', { class: 'count-table' }, h('tbody', {},
          field(t('Gerilim toleransı (AG)'), sel(D.tol, [[10, '+%10 → c 1,10 / 0,90'], [6, '+%6 → c 1,05 / 0,95']], (v) => set('tol')(+v)), t('{c}; cmax / cmin (1 kV üstü 1,10 / 1,00)', { c: SC_CLAUSE.c })),
          field(t('İletken son sıcaklığı θe (°C)'), numIn(D.thetaE, set('thetaE')), t('en küçük akımda R = R20·[1 + 0,004·(θe − 20)]; varsayılan 80 °C, XLPE/EPR kabloda 90 °C')),
          field(t('Darbe akımı yöntemi'), sel(D.method, [['C', t('C — eşdeğer frekans (fc)')], ['B', 'B — 1,15·κ']], set('method')), t('yalnız gözlü / çok kaynaklı adalarda; tek beslemeli radyal ağda R/X doğrudan')),
          field('Tk (s)', numIn(D.Tk, set('Tk')), t('ısıl eşdeğer akım Ith süresi')),
          field('tmin (s)', sel(D.tmin, TMIN_VALUES.map((tt) => [tt, nf(tt, 2)]), (v) => set('tmin')(+v)), t('kesme akımı Ib için en kısa gecikme (μ, q)')),
          field(t('Frekans (Hz)'), sel(D.f, [[50, '50'], [60, '60']], (v) => set('f')(+v))),
          field(t('Motor katkısı'), sel(D.motors, [['auto', t('otomatik (ΣIrM > %1·I"k)')], ['on', t('her zaman')], ['off', tc('zaman', 'hiç')]], set('motors')), t('{clause}; RM/XM = 0,42 (AG motor grubu)', { clause: SC_CLAUSE.motor })),
          field(t('Evirici katkısı (en büyük)'), h('input', { type: 'checkbox', checked: D.conv, onchange: (e) => set('conv')(e.target.checked) }), t('KGK / FV / depolama: akım sınırı (ürün verisi)')),
          field(t('Kablo X(0)/X(1)'), numIn(D.x0ratio, set('x0ratio')), t('dönüş PE / PEN iletkeninden; 4 → (2Z1+Z0)/3 = R + R_PE + j2X')),
          field(t('Elektrik raporuna ekle'), h('input', { type: 'checkbox', checked: D.report, onchange: (e) => set('report')(e.target.checked) }), t('elektrik hesap raporu "Ek hesaplar" bölümü')))),
        h('div', { class: 'section-title' }, t('Kaynak başına kısa devre verileri')),
        h('table', { class: 'count-table' },
          h('thead', {}, h('tr', {}, th(tc('elektrik', 'Kaynak')), th(t('Tür')), th(tc('topraklama', 'Sistem')), th(t('Bağlantı grubu')), th('Z0/Z1'), th('x(0) %'), th(t('Ik1 sınırı ×Ir')), th(t('Eşdeğer (en büyük)')))),
          h('tbody', {}, ...srcRows)),
        h('p', { class: 'note' }, t('Sr, uk, Pk, S"kQ max/min, x"d, cos φ, Ik sınırı ağ modelinde (AGMODELI) girilir. Z0/Z1, x(0) ve bağlantı grubu oranları TİPİK değerlerdir (standart değeri değil) — üretici verisi girilmelidir. Boş bırakılan alan varsayılanı kullanır.')),
        h('div', { class: 'actions', style: 'justify-content:flex-start' }, h('button', { class: 'btn small', type: 'button', onclick: () => edit((x) => { Object.assign(x, SC_DEFAULTS); x.sources = {}; }) }, t('Varsayılanlara dön'))));
    }

    function issuesView(R, mn) {
      const rows = R.issues.map((i) => h('tr', {},
        h('td', { style: `color:${SEV[i.severity]?.[1]};white-space:nowrap;width:1%` }, SEV[i.severity]?.[0] || i.severity),
        h('td', { style: 'white-space:nowrap;width:1%' }, i.mode ? mn(i.mode) : '—'),
        h('td', { style: 'white-space:normal' }, i.text)));
      return h('div', { style: 'max-height:60vh;overflow:auto' }, R.issues.length ? h('table', { class: 'count-table' }, h('tbody', {}, ...rows)) : h('p', { class: 'muted' }, R.buses.length ? t('Bulgu yok.') : t('Ağ modeli boş: denetim yapılmadı.')));
    }

    f.append(body);
    render();
  });
}

// ---------------- elektrik raporu bölümü (isteğe bağlı) ----------------
registerReportSection((D, ctx = {}) => {
  const H = getHost();
  const S = scSettings();
  if (!S.report || !H?.project) return;
  const P = H.project(), { R } = computeSc(S, P && (ctx.list || ctx.src !== undefined) ? { ...P, list: ctx.list || P.list, source: ctx.src !== undefined ? ctx.src : P.source } : undefined); // raporun öbür bölümleriyle aynı pano listesi
  if (!R.buses.length) return;
  const f = (v, d = 2) => (v == null || v === '' || !isFinite(v) ? '—' : (+v / 1000).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }));
  const mn = (id) => R.modes.find((m) => m.id === id)?.name || '';
  D.heading(tOut('Kısa devre akımları — IEC 60909-0:2016 (çok kaynaklı, işletme modları)'), 2);
  D.kv([
    [tOut('Yöntem'), tOut('Eşdeğer gerilim kaynağı, simetrili bileşenler, Z-bus (düğüm admitans matrisinin tersi)')],
    [tOut('Gerilim katsayısı'), (() => { const c = (v) => v.toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 2 }); return `cmax ${c(S.tol === 6 ? 1.05 : 1.1)} / cmin ${c(S.tol === 6 ? 0.95 : 0.9)} (${SC_CLAUSE.c})`; })()],
    [tOut('İletken sıcaklığı'), tOut('20 °C (en büyük) / {thetaE} °C (en küçük)', { thetaE: thetaText(S) })],
    [tOut('İşletme modları'), R.modes.map((m) => m.name).join(', ')],
  ], 8.5, 34);
  D.table([{ t: tOut('Bara'), w: 16 }, { t: 'I"k3 max kA', w: 11, align: 'right' }, { t: 'ip kA', w: 9, align: 'right' }, { t: 'I"k1 max kA', w: 11, align: 'right' }, { t: 'I"k3 min kA', w: 11, align: 'right' }, { t: 'I"k1 min kA', w: 11, align: 'right' }, { t: tOut('Belirleyici mod'), w: 31 }],
    R.buses.filter((b) => b.energizedIn.length).map((b) => [b.name, b.infinite && b.Ik3max == null ? tOut('kaynak verisi yok') : lim(b, f(b.Ik3max)), lim(b, f(b.ipmax)), lim(b, f(b.Ik1max)), lim(b, f(b.Ik3min)), lim(b, f(b.Ik1min, 3)), `${mn(b.Ik3maxMode)} / ${mn(b.Ik1minMode ?? b.Ik3minMode)}`]), { pt: 7.2 });
  for (const i of R.issues.filter((x) => x.severity === 'unchecked')) D.para(`${tOut('Kontrol edilemedi')}: ${toOut(i.text)}`, 7.8);
  sectionErrors(ctx, tOut('Kısa devre'), R.issues, toOut);
});
